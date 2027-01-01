import { recordForwardUndoOperation } from '../../src/data/undo.js'
import { createSqlMindNoteMutator } from '../../src/mind/note-mutations-sql.js'
import { purgeUndoSnapshots } from '../../src/undo/retention.js'
import assert from 'node:assert/strict'
import { sql, type Kysely } from 'kysely'
import { type Database } from '../../src/data/schema.js'
import { createUndoStateMachine, applyUndoInTransaction, UndoError, UndoAdapterConflict, type UndoTransactionPort } from '../../src/undo/state-machine.js'
import type { Backend } from '../../src/data/repositories.js'

const defaultOwner = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222'
const stamp = '2026-01-01 00:00:00.000000', clock = () => '2026-01-02T00:00:00Z'
export async function contract(db: Kysely<Database>, backend: Backend, owner = defaultOwner, port?: UndoTransactionPort) {
  const key = backend === 'sqlite' ? owner.replaceAll('-', '') : owner
  const node = { id: 1, user_id: key, kind: 'note', title: '新', content_md: '', content_plain: '', color: null, ref_type: null, ref_id: null, ref_snapshot: null, origin: 'user', indexed_at: null, indexed_hash: null, version: 1, captured_at: stamp, created_at: stamp, updated_at: stamp, deleted_at: null }
  await db.insertInto('mind_nodes').values(node).execute()
  const snapshot = { kind: 'note', title: '新', content_md: '', content_plain: '', color: null, captured_at: stamp, deleted_at: null }
  const insert = async (id: string, resource = 'mind', extra: Record<string, unknown> = {}) => db.insertInto('undo_operations').values({ id, user_id: key, undo_context_id: 'ctx', group_id: id, resource, action: 'create', target_refs: '[1]', before_state: '{}', after_state: JSON.stringify({ items: { 'note:1': snapshot } }), base_versions: '{}', artifact_refs: '{}', actor_type: 'web', status: 'active', created_at: stamp, undone_at: null, expires_at: null, failure_code: null, ...extra }).execute()
  const events: Record<string, unknown>[] = []
  const api = createUndoStateMachine(port ?? { backend, read: work => work(db), transaction: work => db.transaction().execute(work) }, async (_owner, event) => { events.push(event) }, clock)
  await insert('mind')
  await insert('calendar', 'calendar', { created_at: '2026-01-01 01:00:00.000000' })
  await insert('prototype', 'toString')
  await assert.rejects(api.apply(owner, 'ctx', 'prototype', 'undo'), (e: unknown) => e instanceof UndoError && e.code === 'undo.unsupported')
  assert.equal((await api.preview(owner, 'ctx')).undo?.operation_id, 'calendar')
  await assert.rejects(api.apply(owner, 'ctx', 'calendar', 'undo'), (e: unknown) => e instanceof UndoError && e.code === 'undo.unsupported')
  await assert.rejects(api.apply(other, 'ctx', 'mind', 'undo'), (e: unknown) => e instanceof UndoError && e.statusCode === 404)
  await assert.rejects(api.apply(owner, 'other', 'mind', 'undo'), (e: unknown) => e instanceof UndoError && e.statusCode === 404)
  assert.equal((await api.apply(owner, 'ctx', 'mind', 'undo')).idempotent, false)
  if (backend === 'postgres') {
    const row = await db.selectFrom('undo_operations').select('undone_at').where('id', '=', 'mind').executeTakeFirstOrThrow()
    const dbNow = (await sql<{ now: string }>`SELECT CURRENT_TIMESTAMP AS now`.execute(db)).rows[0]!.now
    assert.ok(Math.abs(new Date(row.undone_at!).getTime() - new Date(dbNow).getTime()) < 15_000)
    assert.ok(Math.abs(new Date(row.undone_at!).getTime() - new Date(clock()).getTime()) > 86_400_000)
  }
  assert.equal((await api.apply(owner, 'ctx', 'mind', 'undo')).idempotent, true)
  assert.equal(events.length, 1)
  assert.ok((await db.selectFrom('mind_nodes').selectAll().where('id', '=', 1).executeTakeFirstOrThrow()).deleted_at)
  await api.apply(owner, 'ctx', 'mind', 'redo')
  assert.equal(events.length, 2)
  assert.equal((await db.selectFrom('mind_nodes').selectAll().where('id', '=', 1).executeTakeFirstOrThrow()).deleted_at, null)
  if (backend === 'postgres') {
    const results = await Promise.all([api.apply(owner, 'ctx', 'mind', 'undo'), api.apply(owner, 'ctx', 'mind', 'undo')])
    assert.deepEqual(results.map(result => result.idempotent).sort(), [false, true])
    assert.equal(events.length, 3)
    await api.apply(owner, 'ctx', 'mind', 'redo')
  }
  const eventCount = events.length
  await db.updateTable('mind_nodes').set({ title: '外部修改' }).where('id', '=', 1).execute()
  await assert.rejects(api.apply(owner, 'ctx', 'mind', 'undo'), (e: unknown) => e instanceof UndoError && e.code === 'undo.conflict')
  assert.equal((await db.selectFrom('undo_operations').selectAll().where('id', '=', 'mind').executeTakeFirstOrThrow()).status, 'conflicted')
  assert.equal(events.length, eventCount)
  await insert('expired', 'mind', { expires_at: stamp, status: 'undone' })
  await assert.rejects(api.apply(owner, 'ctx', 'expired', 'undo'), (e: unknown) => e instanceof UndoError && e.code === 'undo.expired')
  assert.equal((await db.selectFrom('undo_operations').selectAll().where('id', '=', 'expired').executeTakeFirstOrThrow()).status, 'expired')
  await insert('agent', 'mind', { actor_type: 'agent' })
  await assert.rejects(api.apply(owner, 'ctx', 'agent', 'undo'), (e: unknown) => e instanceof UndoError && e.statusCode === 404)
  await insert('calendar-conflict', 'calendar')
  await insert('calendar-success', 'calendar')
  const phases: string[] = [], adapterEvents: Record<string, unknown>[] = []
  const custom = createUndoStateMachine(port ?? { backend, read: work => work(db), transaction: work => db.transaction().execute(work) }, async (_owner, event) => { adapterEvents.push(event) }, clock, {
    calendar: { async apply({ tx, row }) {
      phases.push('apply')
      await tx.updateTable('mind_nodes').set({ title: '适配器写入' }).where('id', '=', 1).execute()
      if (row.id === 'calendar-conflict') throw new UndoAdapterConflict('undo.conflict', '测试冲突')
      return { versions: { 'event:1': 2 }, events: [{ resource: 'calendar' }] }
    } },
  })
  const hooks = {
    async validateClaim() { phases.push('validate') },
    async prepare() { phases.push('prepare') },
    async rollbackExternal() { phases.push('compensate') },
    beforeCommit() { phases.push('beforeCommit') },
    async afterCommit() { phases.push('afterCommit') },
  }
  await assert.rejects(custom.apply(owner, 'ctx', 'calendar-conflict', 'undo', hooks), (e: unknown) => e instanceof UndoError && e.code === 'undo.conflict')
  assert.deepEqual(phases, ['validate', 'prepare', 'apply', 'compensate', 'afterCommit'])
  assert.equal((await db.selectFrom('mind_nodes').selectAll().where('id', '=', 1).executeTakeFirstOrThrow()).title, '外部修改')
  assert.equal((await db.selectFrom('undo_operations').selectAll().where('id', '=', 'calendar-conflict').executeTakeFirstOrThrow()).status, 'conflicted')
  assert.equal(adapterEvents.length, 0)
  phases.length = 0
  await custom.apply(owner, 'ctx', 'calendar-success', 'undo', hooks)
  assert.deepEqual(phases, ['validate', 'prepare', 'apply', 'beforeCommit', 'afterCommit'])
  assert.equal((await db.selectFrom('mind_nodes').selectAll().where('id', '=', 1).executeTakeFirstOrThrow()).title, '适配器写入')
  const changed = await db.selectFrom('undo_operations').selectAll().where('id', '=', 'calendar-success').executeTakeFirstOrThrow()
  assert.equal(changed.status, 'undone')
  const changedState = typeof changed.after_state === 'string' ? JSON.parse(changed.after_state) : changed.after_state as any
  assert.deepEqual(changedState.undo_versions, { 'event:1': 2 })
  assert.deepEqual(adapterEvents, [{ resource: 'calendar' }])
  // 模拟 receipt 调用方：状态变化与结果一同提交，读取旧收据不重新执行或发送事件。
  await db.updateTable('mind_nodes').set({ title: '新', version: 1, deleted_at: null }).where('id', '=', 1).execute()
  await insert('receipt-op')
  const transaction = port?.transaction ?? (<T>(work: (tx: Kysely<Database>) => Promise<T>) => db.transaction().execute(work))
  const writeReceipt = async (tx: Kysely<Database>) => {
    const outcome = await applyUndoInTransaction(tx, backend, owner, 'ctx', 'receipt-op', 'undo', { clock })
    await tx.insertInto('core_operation_receipts').values({ owner_id: key, operation_id: 'receipt-test', fingerprint: 'test', method: 'undo.apply', result_json: JSON.stringify(outcome), created_at: stamp }).execute()
    return outcome
  }
  await assert.rejects(transaction(async tx => { await writeReceipt(tx); throw new Error('注入回滚') }), /注入回滚/)
  assert.equal((await db.selectFrom('undo_operations').select('status').where('id', '=', 'receipt-op').executeTakeFirstOrThrow()).status, 'active')
  assert.equal((await db.selectFrom('mind_nodes').select('deleted_at').where('id', '=', 1).executeTakeFirstOrThrow()).deleted_at, null)
  assert.equal(await db.selectFrom('core_operation_receipts').selectAll().where('operation_id', '=', 'receipt-test').executeTakeFirst(), undefined)
  const first = await transaction(writeReceipt)
  assert.equal(first.result?.events.length, 1)
  const receipt = await db.selectFrom('core_operation_receipts').selectAll().where('operation_id', '=', 'receipt-test').executeTakeFirstOrThrow()
  assert.deepEqual(JSON.parse(receipt.result_json), JSON.parse(JSON.stringify(first)))
  assert.equal((await db.selectFrom('undo_operations').select('status').where('id', '=', 'receipt-op').executeTakeFirstOrThrow()).status, 'undone')
  await insert('receipt-conflict')
  const failed = await transaction(async tx => {
    const outcome = await applyUndoInTransaction(tx, backend, owner, 'ctx', 'receipt-conflict', 'undo', { clock })
    await tx.insertInto('core_operation_receipts').values({ owner_id: key, operation_id: 'receipt-conflict', fingerprint: 'test', method: 'undo.apply', result_json: JSON.stringify(outcome), created_at: stamp }).execute()
    return outcome
  })
  assert.equal(failed.error?.code, 'undo.conflict')
  assert.equal((await db.selectFrom('undo_operations').select('status').where('id', '=', 'receipt-conflict').executeTakeFirstOrThrow()).status, 'conflicted')
  assert.equal(JSON.parse((await db.selectFrom('core_operation_receipts').select('result_json').where('operation_id', '=', 'receipt-conflict').executeTakeFirstOrThrow()).result_json).error.code, 'undo.conflict')

}


export async function retainedUndoContract(db: Kysely<Database>, backend: Backend, owner: string, port: UndoTransactionPort) {
  const key = backend === 'sqlite' ? owner.replaceAll('-', '') : owner
  let now = new Date('2030-01-01T00:00:00Z').getTime()
  const clock = () => new Date(now).toISOString()
  const tick = () => { now += 1000 }
  const api = createUndoStateMachine(port, async () => {}, clock)
  const notes = createSqlMindNoteMutator(db, backend, clock)
  const seed = { user_id: key, kind: 'note', title: '原标题', content_md: '**独立正文**', content_plain: '独立正文',
    color: null, ref_type: null, ref_id: null, ref_snapshot: null, origin: 'user', indexed_at: null, indexed_hash: null,
    version: 1, captured_at: stamp, created_at: stamp, updated_at: stamp, deleted_at: null }
  await db.insertInto('mind_nodes').values([{ ...seed, id: 501 }, { ...seed, id: 502 }]).execute()
  const get = (id = 501) => db.selectFrom('mind_nodes').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
  for (let i = 1; i <= 12; i++) {
    tick()
    await notes.update(owner, 501, { version: i, title: '标题 ' + i }, 'editing')
  }
  const rows = await db.selectFrom('undo_operations').selectAll().where('undo_context_id', '=', 'editing').orderBy('created_at').execute()
  assert.equal(rows.filter(row => row.status === 'active').length, 10)
  assert.ok(rows.slice(0, 2).every(row => row.status === 'expired' && !JSON.stringify(row.before_state).includes('原标题')))
  assert.ok(rows.every(row => !JSON.stringify(row.after_state).includes('独立正文')))
  for (let i = 12; i >= 3; i--) {
    tick()
    const { undo } = await api.preview(owner, 'editing')
    assert.ok(undo)
    await api.apply(owner, 'editing', undo.operation_id, 'undo')
    assert.equal((await get()).title, '标题 ' + (i - 1))
  }
  assert.equal((await api.preview(owner, 'editing')).available, false)
  for (let i = 3; i <= 12; i++) {
    tick()
    const { redo } = await api.preview(owner, 'editing')
    assert.ok(redo)
    await api.apply(owner, 'editing', redo.operation_id, 'redo')
    assert.equal((await get()).title, '标题 ' + i)
  }
  assert.equal((await get()).content_md, seed.content_md)

  tick()
  const before = await Promise.all([get(), get(502)])
  const items = (updated: boolean) => Object.fromEntries(before.map(row => ['note:' + row.id,
    { version: Number(row.version) + Number(updated), deleted_at: null, title: updated ? '批量标题' : row.title }]))
  await db.transaction().execute(async tx => {
    await tx.updateTable('mind_nodes').set({ title: '批量标题', version: sql`version+1` }).where('id', 'in', [501, 502]).execute()
    await recordForwardUndoOperation(tx, backend, { userId: owner, contextId: 'batch', resource: 'mind', action: 'update',
      targetRefs: [{ kind: 'note', id: 501 }, { kind: 'note', id: 502 }], beforeState: { items: items(false) },
      afterState: { items: items(true) }, baseVersions: {} }, clock)
  })
  const batch = (await api.preview(owner, 'batch')).undo!
  assert.equal(batch.target_count, 2)
  await api.apply(owner, 'batch', batch.operation_id, 'undo')
  assert.deepEqual([(await get()).title, (await get(502)).title], ['标题 12', '原标题'])
  await api.apply(owner, 'batch', batch.operation_id, 'redo')
  assert.deepEqual([(await get()).title, (await get(502)).title], ['批量标题', '批量标题'])
  // 独立入口以新版本改其中一个目标，整批旧撤销不能复原任何一条。
  await notes.update(owner, 502, { version: Number((await get(502)).version), title: '另一端' }, 'other')
  await assert.rejects(api.apply(owner, 'batch', batch.operation_id, 'undo'), { code: 'undo.conflict' })
  assert.deepEqual([(await get()).title, (await get(502)).title], ['批量标题', '另一端'])

  tick()
  await db.transaction().execute(tx => recordForwardUndoOperation(tx, backend, {
    userId: owner, contextId: 'oversized', resource: 'mind', action: 'create', targetRefs: [],
    beforeState: {}, afterState: { filler: 'x'.repeat(16 * 1024 * 1024) }, baseVersions: {},
  }, clock))
  assert.equal((await api.preview(owner, 'oversized')).available, false)
  assert.equal((await api.preview(owner, 'editing')).available, true)

  tick()
  const last = (await api.preview(owner, 'other')).undo!
  await api.apply(owner, 'other', last.operation_id, 'undo')
  tick()
  await notes.update(owner, 502, { version: Number((await get(502)).version), title: '新分支' }, 'other')
  const discarded = await db.selectFrom('undo_operations').selectAll().where('id', '=', last.operation_id).executeTakeFirstOrThrow()
  assert.equal(discarded.status, 'expired')
  assert.deepEqual(typeof discarded.after_state === 'string' ? JSON.parse(discarded.after_state) : discarded.after_state, {})
  assert.equal((await api.preview(owner, 'other')).redo_available, false)

  now += 31 * 86_400_000
  assert.equal((await api.preview(owner, 'editing')).available, false)
  await purgeUndoSnapshots(db, backend, clock)
  assert.equal((await db.selectFrom('undo_operations').select('status').where('undo_context_id', '=', 'editing')
    .where('status', '=', 'active').execute()).length, 0)
  for (const name of ['quota-a', 'quota-b']) {
    tick()
    await db.transaction().execute(tx => recordForwardUndoOperation(tx, backend, {
      userId: owner, contextId: name, resource: 'mind', action: 'create', targetRefs: [],
      beforeState: {}, afterState: { filler: 'x'.repeat(9 * 1024 * 1024) }, baseVersions: {},
    }, clock))
  }
  assert.equal((await api.preview(owner, 'quota-a')).available, false)
  assert.equal((await api.preview(owner, 'quota-b')).available, true)
  const oldQuota = await db.selectFrom('undo_operations').select('after_state').where('undo_context_id', '=', 'quota-a').executeTakeFirstOrThrow()
  assert.deepEqual(typeof oldQuota.after_state === 'string' ? JSON.parse(oldQuota.after_state) : oldQuota.after_state, {})
}
