import { ATTACHMENT_MAX_BYTES } from '@gugu/agent/attachments/limits'
import { readTransferFiles, transferSnapshot } from '../../../src/attachments/transfer.js'
import { subagentTransfer, withTransferStorage } from '@gugu/agent-store/subagent/transfer'
import { transferContent, transferTurn } from '@gugu/agent/attachments/transfer'
import SQLite from 'better-sqlite3'
import { initializeSchema } from '../../../../database/src/migrations/baseline/sqlite.js'
import { logicalMigrations } from '../../../../database/src/migrations/catalog.js'
import { migrateSqliteLogical } from '../../../../database/src/sqlite/logical-migrations.js'
import { createSqliteAgentSessionSource } from '@gugu/agent-host/sqlite/source'
import { admitSqliteBackgroundWake } from '@gugu/agent-store/run/sqlite/admission'
import { mkdtemp, open, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sql } from 'kysely'
import { createSubagentDeliveryStore } from '@gugu/agent-store/subagent/registration'
import { claimBackgroundWait, dispatchBackgroundWait, flushBackgroundWaits, readReadyBackgroundWaits, registerBackgroundWait } from '@gugu/agent-store/subagent/background-wait'
import { createAgentInbox } from '@gugu/agent-store/subagent/inbox'
import { createSubagentServiceTools } from '@gugu/agent-store/subagent/tools'
import { createSubagentService } from '@gugu/agent/subagent/service'
import { createSqliteAgentRunCoordination } from '@gugu/agent-store/run/sqlite/coordination'
import { createSqliteAgentRunLeasePort } from '@gugu/agent-store/run/sqlite/store'
import { createSqliteAgentRunStore } from '@gugu/agent-host/sqlite/store'
import { createDesktopAgentSession, listDesktopAgentSessions } from '../../../src/sessions/desktop.js'
import { createSqlAgentToolEventDetails } from '@gugu/agent-store/sessions/tool-event-details'
import { initialCheckpoint } from '../../fixtures/run-checkpoint.js'
import type { RunCheckpoint } from '@gugu/agent/models'
import { initializeSqlite, openSqliteRuntime } from '../../../src/data/sqlite.js'

function communicationPorts(db: Parameters<typeof createAgentInbox>[0], secret: string) {
  return {
    inbox: createAgentInbox(db, secret),
    childCheckpoints: createSqliteAgentRunStore(db, secret, { async writeHistory() {} }),
    async schedule() {},
    async requestCancellation() { throw new Error('本用例不应执行取消') },
    parentBinding: async () => ({ agentId: 'builtin:main', modelIdentity: '合成模型' }),
    authorizeResources: async () => true,
  }
}

it('子会话分页跨过原先的 32 条上限，同时间的记录不重不漏，拒绝跨父会话游标和未授权资源', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gugu-pages-'))
  try {
    const path = join(dir, 'test.sqlite')
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const db = runtime.db
      const session = await db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '合成父会话'))
      const parent = { ownerId, sessionId: String(session.id), runId: 'parent' }
      const secret = '合成测试密钥'
      const deliveries = createSubagentDeliveryStore(db, secret, () => '2026-01-01T00:00:00.000Z', 'sqlite')
      const service = createSubagentService({ ...communicationPorts(db, secret), deliveries,
        authorizeResources: async (_, refs) => !refs.length })
      const signal = new AbortController().signal
      await expect(service.spawn(parent, 'bad', 'searcher', { task: '核对', resourceRefs: ['session:1'] }, signal))
        .rejects.toMatchObject({ code: 'INVALID_RESOURCE_REFS' })
      const ids = []
      for (let n = 0; n < 34; n++) {
        const { run } = await service.spawn(parent, String(n), 'searcher', { task: '核对' }, signal)
        await deliveries.complete(parent, run.runId, { status: 'completed', finalMessage: '完成' })
        ids.push(run.childId)
      }
      const page = await service.list(parent, 6, undefined, true)
      expect(page.runs).toHaveLength(6)
      expect(page.creators?.[0]?.id).toBe('builtin:searcher')
      const cursor = page.next_cursor!
      await expect(service.list({ ...parent, sessionId: '999' }, 6, cursor)).rejects.toMatchObject({ code: 'INVALID_CURSOR' })
      const rest = await service.list(parent, 50, cursor)
      expect(rest.next_cursor).toBeNull()
      expect([...page.runs, ...rest.runs].map(r => r.childId)).toEqual(ids.sort())
    } finally { await runtime.close() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

it('迁移旧派单后从同一父会话的新 Run 恢复子 Agent 身份并投递消息', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-subagent-conversation-'))
  const path = join(directory, 'agent.sqlite')
  const secret = '合成迁移密钥'
  try {
    const currentPath = join(directory, 'current.sqlite')
    await initializeSqlite(currentPath)
    const first = await openSqliteRuntime(currentPath)
    let parent, child
    try {
      const session = await first.runtime.db.transaction().execute(tx => createDesktopAgentSession(tx, first.ownerId, '合成父会话'))
      parent = { ownerId: first.ownerId, sessionId: String(session.id), runId: '原始父运行' }
      const store = createSubagentDeliveryStore(first.runtime.db, secret, undefined, 'sqlite')
      child = await store.admit(parent, '派单', '合成请求', { input: { task: '合成任务' }, modelIdentity: '合成模型' })
    } finally { await first.runtime.close() }
    const old = new SQLite(path)
    try {
      initializeSchema(old, parent.ownerId)
      migrateSqliteLogical(old, 'apply', logicalMigrations.filter(item => item.id < '0073'))
      old.prepare('ATTACH DATABASE ? AS current_fixture').run(currentPath)
      // 仅复制旧版会话列，后续迁移新增的字段不属于旧表。
      const columns = old.prepare("SELECT name FROM pragma_table_info('conversation_sessions') ORDER BY cid")
        .pluck().all().map(name => '"' + String(name).replaceAll('"', '""') + '"').join(',')
      old.exec(`
        INSERT INTO conversation_sessions (${columns}) SELECT ${columns} FROM current_fixture.agent_sessions;
        INSERT INTO agent_subagent_deliveries SELECT * FROM current_fixture.agent_subagent_deliveries;
        INSERT INTO agent_subagent_sessions(child_run_id,child_session_id)
          SELECT child_run_id,child_session_id FROM current_fixture.agent_subagent_executions;
        INSERT INTO agent_subagent_launches(child_run_id,nonce,payload)
          SELECT child_run_id,nonce,payload FROM current_fixture.agent_subagent_executions;
      `)
    } finally { old.close() }
    const reopened = await openSqliteRuntime(path)
    try {
      const store = createSubagentDeliveryStore(reopened.runtime.db, secret, undefined, 'sqlite')
      const inbox = createAgentInbox(reopened.runtime.db, secret)
      const nextParent = { ...parent, runId: '下一父运行' }
      const resolved = await store.resolveChildSession(nextParent, child.childId)
      expect(resolved).toMatchObject({ parent, delivery: { childId: child.childId, runId: child.runId } })
      const execution = (await store.childIdentity(parent, child.runId))!
      expect(await inbox.send(nextParent, { childId: child.childId }, '追加', '后续问题')).not.toBeNull()
      expect(await inbox.pending(execution)).toMatchObject([{ message: '后续问题' }])
      const stranger = { ...nextParent, sessionId: '999' }
      expect(await store.resolveChildSession(stranger, child.childId)).toBeNull()
      expect(await inbox.send(stranger, { childId: child.childId }, '追加', '越权消息')).toBeNull()
      expect(await store.complete(parent, child.runId, { status: 'completed', finalMessage: '原坐标加密结果' })).toBe(true)
      expect((await store.resolveChildSession(nextParent, child.childId))?.delivery.outcome)
        .toMatchObject({ finalMessage: '原坐标加密结果' })
      const service = createSubagentService({ ...communicationPorts(reopened.runtime.db, secret), deliveries: store,
        childCheckpoints: {
          async read(identity) {
            if (identity.runId !== child.runId) return null
            const at = new Date(0).toISOString()
            return { ...await initialCheckpoint(identity), round: 1, status: 'completed', displayTimeline: [
              { kind: 'tool', eventId: 'event-1', runId: identity.runId, sequence: 1, anchorMessageId: null,
                timelineOrder: null, createdAt: at, updatedAt: at, roundId: `${child.runId}:1`, toolName: 'call_tool', toolStatus: 'success',
                toolInput: { tool_name: 'shell', arguments: { description: '检查合成目录', command: '合成命令' } },
                toolResult: '合成原始输出', toolDurationMs: 180 },
            ] } satisfies RunCheckpoint<unknown>
          },
        },
      })
      expect(await service.inspect(nextParent, child.childId)).toMatchObject({ run: { childId: child.childId, status: 'completed' } })
      expect(await service.inspect(nextParent, child.childId, undefined, 1, true))
        .toMatchObject({ task: '合成任务', finalMessage: '原坐标加密结果' })
      const snapshot = await service.snapshot(nextParent, child.childId)
      expect(snapshot?.rounds[0]?.toolCalls).toEqual([
        { name: 'shell', shellDescription: '检查合成目录', status: 'success', elapsedMs: 180 },
      ])
      expect(await service.inspect(nextParent, child.childId)).toMatchObject({
        rounds: [{ toolCalls: [{ name: 'call_tool', status: 'success', elapsedMs: 180 }] }],
      })
      await expect(service.snapshot(stranger, child.childId)).resolves.toBeNull()
      expect(await service.inspect(nextParent)).toMatchObject({ runs: [{ childId: child.childId, status: 'completed' }] })
      expect(await service.cancel(nextParent, child.childId)).toEqual({ childId: child.childId, agentId: 'builtin:searcher', status: 'completed' })
      await expect(service.inspect(stranger, child.childId)).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
      const input = { input: { task: '空闲后继续' }, modelIdentity: '合成模型' }
      const attempts = await Promise.all([
        store.continueChildSession(nextParent, child.childId, '续聊', input),
        store.continueChildSession(nextParent, child.childId, '续聊', input),
      ])
      expect(attempts.map(attempt => attempt?.created).sort()).toEqual([false, true])
      const nextRunId = attempts[0]!.runId
      expect(attempts[1]?.runId).toBe(nextRunId)
      expect((await store.childIdentity(nextParent, nextRunId))?.sessionId).toBe(execution.sessionId)
      expect(await store.readLaunch(nextParent, nextRunId)).toMatchObject({ childId: child.childId, previousRunId: child.runId })
      const admitted = await sql`SELECT run_id FROM agent_run_admissions WHERE run_id=${nextRunId}`.execute(reopened.runtime.db)
      expect(admitted.rows).toEqual([{ run_id: nextRunId }])
      expect(await store.complete(nextParent, nextRunId, { status: 'completed', finalMessage: '续聊恢复完成' })).toBe(true)
      const laterParent = { ...nextParent, runId: '再下一父运行' }
      const queued = (await store.continueChildSession(laterParent, child.childId, '最后追问', input))!
      const queuedIdentity = (await store.childIdentity(laterParent, queued.runId))!
      const checkpoints = createSqliteAgentRunStore(reopened.runtime.db, secret, { async writeHistory() {} })
      const { cancellation } = createSqliteAgentRunCoordination(reopened.runtime.db, checkpoints)
      const cancelled = createSubagentService({
        ...communicationPorts(reopened.runtime.db, secret), deliveries: store, childCheckpoints: checkpoints,
        parentBinding: async () => ({ agentId: 'builtin:main', modelIdentity: '合成模型' }),
        authorizeResources: async () => true,
        async requestCancellation(target) {
          await cancellation.request(target)
          await cancellation.notify(target)
        },
      })
      expect(await cancelled.cancel(nextParent, child.childId)).toEqual({ childId: child.childId, agentId: 'builtin:searcher', status: 'cancelling' })
      expect(await cancellation.isRequested(queuedIdentity)).toBe(true)
      expect(await checkpoints.read(queuedIdentity)).toBeNull()
      await sql`DELETE FROM agent_run_controls WHERE run_id=${queuedIdentity.runId}`.execute(reopened.runtime.db)
      await cancelled.cancelChildren(nextParent)
      expect(await cancellation.isRequested(queuedIdentity)).toBe(false)
      await cancelled.cancelChildren(laterParent)
      expect(await cancellation.isRequested(queuedIdentity)).toBe(true)
      expect(await checkpoints.read(queuedIdentity)).toBeNull()
    } finally { await reopened.runtime.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it('SQLite 重开后 wait 返回对应轮次的结果，正文在父回执提交前保持可领取', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-subagent-delivery-'))
  const path = join(directory, 'agent.sqlite')
  const secret = '合成子运行交付密钥'
  const finalMessage = '已完成合成研究。'
  const signal = new AbortController().signal
  await initializeSqlite(path)
  try {
    const first = await openSqliteRuntime(path)
    const session = await first.runtime.db.transaction().execute(tx => createDesktopAgentSession(tx, first.ownerId, '合成父会话'))
    const parent = { ownerId: first.ownerId, sessionId: String(session.id), runId: '合成父运行' }
    const deliveries = createSubagentDeliveryStore(first.runtime.db, secret, undefined, 'sqlite')
    const service = createSubagentService({ ...communicationPorts(first.runtime.db, secret), deliveries })
    const messageTool = createSubagentServiceTools(service).find(tool => tool.definition.name === 'agent_message')!
    const input = { agentId: 'searcher', task: '合成任务' }
    expect(messageTool.validate({ ...input, action: 'spawn' }).success).toBe(true)
    expect(messageTool.validate({ ...input, action: 'start' }).success).toBe(false)
    let childId: string
    try {
      await expect(service.spawn(parent, '未知派单', 'synthetic-unknown', { task: '合成任务' }, signal))
        .rejects.toMatchObject({ code: 'AGENT_NOT_FOUND' })
      const start = await service.spawn(parent, '派单', 'searcher', { task: '合成任务' }, signal)
      expect(start.run.agentId).toBe('builtin:searcher')
      childId = start.run.childId
      const result = await deliveries.read(parent, childId)
      await first.runtime.db.transaction().execute(async tx => {
        await deliveries.setChildWait(tx, parent, childId, 5000)
        const waits = await sql<{ child_id: string }>`SELECT child_id FROM agent_subagent_waits
          WHERE parent_run_id=${parent.runId}`.execute(tx)
        expect(waits.rows[0]?.child_id.slice(0, 8)).toBe(childId)
        await deliveries.setChildWait(tx, parent, null, null)
        expect((await sql`SELECT 1 FROM agent_subagent_waits WHERE parent_run_id=${parent.runId}`.execute(tx)).rows).toEqual([])
      })
      expect(await deliveries.complete(parent, result!.runId, { status: 'completed', finalMessage })).toBe(true)
      expect(await service.wait(parent, childId, signal)).toEqual({ childId, agentId: 'builtin:searcher', status: 'completed', run_id: expect.any(String), finalMessage })
      const { rows } = await sql<{ payload: Buffer }>`SELECT payload FROM agent_subagent_deliveries`.execute(first.runtime.db)
      expect(rows[0]?.payload.toString('utf8')).not.toContain(finalMessage)
    } finally { await first.runtime.close() }

    const reopened = await openSqliteRuntime(path)
    const restored = createSubagentDeliveryStore(reopened.runtime.db, secret, undefined, 'sqlite')
    let scheduled = 0
    const restarted = createSubagentService({ ...communicationPorts(reopened.runtime.db, secret), deliveries: restored,
      async schedule() { scheduled++ } })
    try {
      const start = await restarted.spawn(parent, '派单', 'builtin:searcher', { task: '合成任务' }, signal)
      expect(start.run.childId).toBe(childId)
      expect(scheduled).toBe(0)
      expect(await restarted.wait(parent, childId, signal)).toEqual({ childId, agentId: 'builtin:searcher', status: 'completed', run_id: expect.any(String), finalMessage })
      await expect(restarted.wait({ ...parent, runId: '其他父运行' }, childId, signal)).resolves.toMatchObject({ run_id: start.run.runId, finalMessage })
      await expect(reopened.runtime.db.transaction().execute(async tx => {
        expect(await restored.markConsumedBatch(tx, parent, [childId, 'missing'], 3)).toBe(false)
        throw new Error('模拟父 checkpoint 回滚')
      })).rejects.toThrow('模拟父 checkpoint 回滚')
      expect(await reopened.runtime.db.transaction().execute(tx => restored.pruneConsumed(tx, parent, 3))).toBe(0)
      expect(await restarted.wait(parent, childId, signal)).toEqual({ childId, agentId: 'builtin:searcher', status: 'completed', run_id: expect.any(String), finalMessage })
      expect(await restored.pending(parent)).toMatchObject([{ childId, finalMessage }])
      await reopened.runtime.db.transaction().execute(tx => restored.markConsumedBatch(tx, parent, [childId], 3))
      expect(await restored.pending(parent)).toEqual([])
      expect(await restarted.wait(parent, childId, signal)).toEqual({ childId, agentId: 'builtin:searcher', status: 'completed', run_id: expect.any(String), finalMessage })
      const timeline = JSON.stringify([{
        kind: 'tool', toolName: 'agent_wait', runId: parent.runId,
        toolInput: { childId }, toolResult: { childId, status: 'completed' },
      }, {
        kind: 'tool', toolName: 'agent_wait', runId: '其他父运行', toolInput: { childId },
      }])
      await sql`INSERT INTO agent_messages(id,session_id,message_seq,role,content,created_at,display_timeline)
        VALUES (100,${session.id},1,'assistant','','2026-01-01 00:00:00.000000',${timeline})`.execute(reopened.runtime.db)
      const details = createSqlAgentToolEventDetails(reopened.runtime.db, 'sqlite', () => secret)
      expect(await details(parent.ownerId, session.id, 100, 0)).toMatchObject({ toolResult: {
        childId, status: 'completed',
      } })
      expect(await details(parent.ownerId, session.id, 100, 1)).toEqual({ toolInput: { childId } })
      expect(await reopened.runtime.db.transaction().execute(tx => restored.pruneConsumed(tx, parent, 2))).toBe(0)
      expect(await reopened.runtime.db.transaction().execute(tx => restored.pruneConsumed(tx, parent, 3))).toBe(1)
      const background = await restarted.spawn(parent, '后台派单', 'builtin:searcher',
        { task: '后台任务', allowBackgroundReport: true }, signal)
      const backgroundId = background.run.childId
      const backgroundRun = await restored.read(parent, backgroundId)
      const observer = { ...parent, runId: '后续观察运行' }
      expect(await restored.readBackgroundWaitTarget(observer, backgroundId))
        .toEqual({ parentRunId: parent.runId, status: 'queued' })
      expect(await restored.readBackgroundWaitTarget({ ...observer, sessionId: '999' }, backgroundId)).toBeNull()
      expect(await restarted.wait({ ...parent, runId: '其他父运行' }, backgroundId, signal))
        .toEqual({ childId: backgroundId, run_id: backgroundRun!.runId, agentId: 'builtin:searcher', status: 'queued' })
      const waiter = { ...parent, runId: '等待运行' }
      const wait = { toolCallId: '等待调用', childParentRunId: parent.runId, childId: backgroundId, deadlineMs: 1000 }
      await reopened.runtime.db.transaction().execute(tx => registerBackgroundWait(tx, waiter, wait))
      const claim = (now: number) => reopened.runtime.db.transaction().execute(tx => claimBackgroundWait(tx, waiter, wait.toolCallId, now))
      expect(await claim(999)).toBeNull()
      const ready = (now: number) => readReadyBackgroundWaits(reopened.runtime.db, waiter.ownerId, now)
      expect(await ready(999)).toEqual([])
      expect(await ready(1000)).toEqual([{ identity: waiter, toolCallId: wait.toolCallId }])
      const entry = { identity: waiter, toolCallId: wait.toolCallId }
      await expect(dispatchBackgroundWait(reopened.runtime.db, entry, 1000, async () => {
        throw new Error('模拟唤醒入队失败')
      })).rejects.toThrow('模拟唤醒入队失败')
      const wakeInbox = createAgentInbox(reopened.runtime.db, secret)
      const flush = () => flushBackgroundWaits(reopened.runtime.db, waiter.ownerId, 1000, async (tx, wake) => {
        await wakeInbox.enqueueBackgroundWait(tx, wake)
        expect(wake).toEqual({ ...entry, childId: backgroundId, runId: backgroundRun!.runId, status: 'queued', timedOut: true })
      })
      expect(await flush()).toBe(1)
      expect(await flush()).toBe(0)
      expect(await wakeInbox.pending({ ...parent, runId: '后续主运行' })).toMatchObject([
        { message: expect.stringContaining('[timed_out]true') },
      ])
      expect(await wakeInbox.pending({ ...parent, sessionId: '999' })).toEqual([])
      const wakeRun = { ...parent, runId: '合成自动唤醒' }
      const admitWake = (identity: typeof wakeRun) => reopened.runtime.db.transaction().execute(tx => admitSqliteBackgroundWake(tx, identity))
      expect(await admitWake({ ...wakeRun, sessionId: '999' })).toBeNull()
      const anchor = await admitWake(wakeRun)
      expect(anchor).toEqual(expect.any(Number))
      expect(await admitWake({ ...wakeRun, runId: '另一个唤醒' })).toBeNull()
      const { rows: [anchorRow] } = await sql<{ role: string; content: string }>
        `SELECT role,content FROM agent_messages WHERE id=${anchor}`.execute(reopened.runtime.db)
      expect(anchorRow).toEqual({ role: 'system', content: '' })
      const sessionSource = createSqliteAgentSessionSource(reopened.runtime.db)
      expect(await sessionSource.currentTurn(wakeRun)).toEqual({ extraReminder: expect.stringContaining('子任务') })
      expect((await sessionSource.historyReader.read(wakeRun)).rows.some(row => String(row.id) === String(anchor))).toBe(false)
      expect(await restored.complete(parent, backgroundRun!.runId, { status: 'completed', finalMessage })).toBe(true)
      expect(await claim(1001)).toBeNull()
      expect(await ready(1001)).toEqual([])
      const late = { ...wait, toolCallId: '晚于期限完成的等待' }
      await reopened.runtime.db.transaction().execute(tx => registerBackgroundWait(tx, waiter, late))
      expect(await reopened.runtime.db.transaction().execute(tx => claimBackgroundWait(tx, waiter, late.toolCallId, 1001)))
        .toEqual({ child_id: backgroundId, child_run_id: backgroundRun!.runId, status: 'completed', resolution: 'timeout' })
      const nextWait = { ...wait, toolCallId: '完成后的等待', deadlineMs: null }
      await reopened.runtime.db.transaction().execute(tx => registerBackgroundWait(tx, waiter, nextWait))
      expect(await reopened.runtime.db.transaction().execute(tx => claimBackgroundWait(tx, waiter, nextWait.toolCallId, 1001)))
        .toEqual({ child_id: backgroundId, child_run_id: backgroundRun!.runId, status: 'completed', resolution: 'completed' })

      expect(await restarted.wait({ ...parent, runId: '其他父运行' }, backgroundId, signal))
        .toEqual({ childId: backgroundId, run_id: backgroundRun!.runId, agentId: 'builtin:searcher', status: 'completed', finalMessage })
      await expect(restarted.wait({ ...parent, sessionId: String(session.id + 1) }, backgroundId, signal))
        .rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
      const nextParent = { ...parent, runId: '其他父运行' }
      expect(await restarted.waitInbox(nextParent, signal)).toEqual({
        messages: [expect.any(String)], finals: [{ childId: backgroundId, status: 'completed', run_id: backgroundRun!.runId }],
      })
      expect(await restored.pending({ ...nextParent, sessionId: String(session.id + 1) })).toEqual([])
      const [delivery] = await restored.pending(nextParent)
      expect(delivery?.deliveryRunId).toBe(backgroundRun!.runId)
      await reopened.runtime.db.transaction().execute(tx =>
        restored.markConsumedBatch(tx, nextParent, [`run:${delivery!.deliveryRunId}`], 5))
      const [wakeMessage] = await wakeInbox.pending(nextParent)
      expect(wakeMessage?.message).toContain('[timed_out]true')
      await sql`UPDATE agent_inbox_messages SET consumed_checkpoint_version=4 WHERE message_id=${wakeMessage!.id}`.execute(reopened.runtime.db)
      expect(await restarted.waitInbox(nextParent, signal)).toEqual({ messages: [], finals: [] })
      expect(await restored.readOutcomeByExecution(nextParent, backgroundRun!.runId, backgroundId))
        .toMatchObject({ finalMessage })
    } finally { await reopened.runtime.close() }
  } finally { await rm(directory, { force: true, recursive: true }) }
})

it('子 checkpoint 已提交而交付未提交时，SQLite 重开后并发 wait 只补交一次 final', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-subagent-recover-'))
  const path = join(directory, 'agent.sqlite')
  const secret = '合成恢复密钥'
  const finalMessage = '已提交的合成子任务结论'
  const signal = new AbortController().signal
  try {
    await initializeSqlite(path)
    const first = await openSqliteRuntime(path)
    const { ownerId } = first
    const parent = { ownerId, sessionId: '1', runId: '合成父运行' }
    let childId: string
    try {
      const db = first.runtime.db
      await db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '合成父会话'))
      const deliveries = createSubagentDeliveryStore(db, secret, undefined, 'sqlite')
      const launchConfig = { input: { task: '合成任务' }, modelIdentity: '合成模型' }
      await expect(deliveries.admit({ ...parent, sessionId: '99' }, '错误派单', '合成任务', launchConfig)).rejects.toThrow('父运行会话不可用')
      const child = await deliveries.admit(parent, '派单', '合成任务', launchConfig)
      childId = child.childId
      expect((await sql`SELECT 1 FROM agent_subagent_sessions`.execute(db)).rows).toEqual([])
      expect((await sql`SELECT 1 FROM agent_subagent_launches`.execute(db)).rows).toEqual([])
      const identity = (await deliveries.childIdentity(parent, child.runId))!
      expect(identity.sessionId).not.toBe(parent.sessionId)
      expect(await deliveries.admit(parent, '派单', '合成任务', launchConfig)).toMatchObject({ runId: child.runId, created: false })
      expect(await deliveries.childIdentity({ ...parent, runId: '另一个父运行' }, child.runId)).toBeNull()
      expect(await listDesktopAgentSessions(db, ownerId)).toMatchObject([{ id: Number(parent.sessionId) }])
      const { rows } = await sql<{ count: number }>`SELECT count(*) AS count FROM agent_subagent_deliveries`.execute(db)
      expect(Number(rows[0]!.count)).toBe(1)
      const leases = createSqliteAgentRunLeasePort(db)
      const lease = (await leases.acquire(identity))!
      const store = createSqliteAgentRunStore(db, secret, { async writeHistory() {} })
      const checkpoint = { identity, version: 0, sequence: 0, status: 'running', text: '', phase: 'idle', context: null } as RunCheckpoint<unknown>
      try {
        await store.create(checkpoint, lease, [])
        await store.commit({
          identity, expectedVersion: 0, lease, events: [], history: null, interactionReceipt: null,
          checkpoint: { ...checkpoint, version: 1, status: 'completed', text: finalMessage },
        })
      } finally { await leases.release(identity, lease) }
      expect((await deliveries.read(parent, childId))?.outcome).toBeNull()
    } finally { await first.runtime.close() }

    const reopened = await openSqliteRuntime(path)
    const db = reopened.runtime.db
    const deliveries = createSubagentDeliveryStore(db, secret, undefined, 'sqlite')
    const store = createSqliteAgentRunStore(db, secret, { async writeHistory() {} })
    const options = {
      ...communicationPorts(db, secret), deliveries, childCheckpoints: store,
      parentBinding: async () => ({ agentId: 'builtin:main', modelIdentity: '合成模型' }),
      authorizeResources: async () => true,
    }
    const readers = [createSubagentService(options), createSubagentService(options)]
    try {
      const expected = { childId, status: 'completed', finalMessage }
      await deliveries.repairTerminalDeliveries(store, ownerId)
      expect(await deliveries.pending(parent)).toEqual([{ ...expected, deliveryRunId: (await deliveries.read(parent, childId))!.runId }])
      expect(await Promise.all(readers.map(service => service.wait(parent, childId, signal)))).toEqual(Array.from({ length: readers.length }, () => ({ childId, agentId: 'builtin:searcher', status: 'completed', run_id: expect.any(String), finalMessage })))
      expect(await deliveries.pending(parent)).toEqual([{ ...expected, deliveryRunId: (await deliveries.read(parent, childId))!.runId }])
      await db.transaction().execute(tx => deliveries.markConsumedBatch(tx, parent, [childId], 2))
      expect(await readers[0]!.wait(parent, childId, signal)).toEqual({ childId, agentId: 'builtin:searcher', status: 'completed', run_id: expect.any(String), finalMessage })
      expect(await deliveries.pending(parent)).toEqual([])
    } finally {
      await reopened.runtime.close()
    }
  } finally { await rm(directory, { force: true, recursive: true }) }
})

const postgresUrl = process.env.GUGU_CORE_TEST_POSTGRES_URL
it.skipIf(!postgresUrl)('PostgreSQL 重连后复用已提交的终态和短 ID', async () => {
  const [{ randomUUID }, { Pool }, { createPostgresRuntime }, { subagentDeliveries }] = await Promise.all([
    import('node:crypto'), import('pg'), import('../../../src/data/postgres.js'),
    import('@gugu/database/postgres/migrations/0028_subagent_deliveries'),
  ])
  const schema = `subagent_delivery_${randomUUID().replaceAll('-', '')}`
  const parent = { ownerId: randomUUID(), sessionId: '1', runId: '合成父运行' }
  const admin = new Pool({ connectionString: postgresUrl })
  const pool = new Pool({ connectionString: postgresUrl, options: `-c search_path=${schema}` })
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`)
    await pool.query('CREATE TABLE agent_run_checkpoints (fixture_id integer)')
    expect(await subagentDeliveries.apply(pool)).toBe('applied')
    const { subagentBackgroundWaits } = await import('../../../../database/src/migrations/0061_subagent_background_waits.js')
    const { compileLogicalMigrations } = await import('../../../../database/src/migrations/plan.js')
    const [migration] = compileLogicalMigrations('postgres', [subagentBackgroundWaits])
    for (const statement of migration!.statements) await pool.query(statement.sql, [...statement.parameters])
    const secret = '合成子运行交付密钥'
    const first = await createPostgresRuntime({ url: postgresUrl!, schema })
    const childId = 'd00d1234'
    const runId = randomUUID()
    const outcome = { status: 'completed' as const, finalMessage: '合成 PostgreSQL 最终回复' }
    try {
      // 此存储层用例从普通派单已经提交的交付记录开始。
      await sql`INSERT INTO agent_subagent_deliveries
        (owner_id,parent_session_id,parent_run_id,call_id,child_id,child_run_id,request_digest,status,updated_at)
        VALUES (${parent.ownerId},${parent.sessionId},${parent.runId},'合成调用',${childId},${runId},
          '合成请求','queued',${new Date().toISOString()})`.execute(first.db)
      const wait = { childParentRunId: parent.runId, childId, toolCallId: '等待工具', deadlineMs: 10 }
      await first.db.transaction().execute(tx => registerBackgroundWait(tx, parent, wait))
      const entry = { identity: parent, toolCallId: wait.toolCallId }
      expect(await readReadyBackgroundWaits(first.db, null, 9)).toEqual([])
      expect(await readReadyBackgroundWaits(first.db, null, 10)).toEqual([entry])
      const wake = () => dispatchBackgroundWait(first.db, entry, 10, async (_tx, result) => {
        expect(result).toEqual({ ...entry, childId, runId, status: 'queued', timedOut: true })
      })
      expect((await Promise.all([wake(), wake()])).sort()).toEqual([false, true])
      const store = createSubagentDeliveryStore(first.db, secret, undefined, 'postgres')
      expect(await store.complete(parent, runId, outcome)).toBe(true)
      expect(await store.complete(parent, runId, { ...outcome, finalMessage: '重复覆盖' })).toBe(false)
    } finally { await first.close() }
    const second = await createPostgresRuntime({ url: postgresUrl!, schema })
    try {
      const store = createSubagentDeliveryStore(second.db, secret, undefined, 'postgres')
      expect(await store.read(parent, childId)).toMatchObject({ childId, runId })
      expect((await store.read(parent, childId))?.outcome).toEqual({ childId, ...outcome })
      expect(await store.read({ ...parent, ownerId: randomUUID() }, childId)).toBeNull()
    } finally { await second.close() }
  } finally {
    await pool.end()
    await admin.query(`DROP SCHEMA "${schema}" CASCADE`)
    await admin.end()
  }
})

it('双向收件箱重启后按 Run 恢复，消费失败回滚且发送重放不重复入箱', async () => {
  const { createAgentInbox } = await import('@gugu/agent-store/subagent/inbox')
  const directory = await mkdtemp(join(tmpdir(), 'gugu-inbox-'))
  const path = join(directory, 'agent.sqlite')
  const secret = '合成收件箱密钥'
  try {
    await initializeSqlite(path)
    const initial = await openSqliteRuntime(path)
    const parent = { ownerId: initial.ownerId, sessionId: '1', runId: '合成父运行' }
    let child: typeof parent
    let ids: { childId: string; messageId: string }
    try {
      const { db } = initial.runtime
      await db.transaction().execute(tx => createDesktopAgentSession(tx, initial.ownerId, '合成父会话'))
      const deliveries = createSubagentDeliveryStore(db, secret, undefined, 'sqlite')
      const launch = await deliveries.admit(parent, '派单', '合成输入', { input: { task: '合成输入' }, modelIdentity: '合成模型' })
      child = (await deliveries.childIdentity(parent, launch.runId))!
      const notified: Array<typeof parent> = []
      const inbox = createAgentInbox(db, secret, { async onMessageCommitted(recipient) {
        expect(await inbox.pending(recipient)).toHaveLength(1)
        notified.push(recipient)
      } })
      const sent = (await inbox.send(parent, { childId: launch.childId }, '补充', '合成补充指令'))!
      ids = { childId: launch.childId, messageId: sent.messageId }
      expect(await inbox.send(child, { parent: true }, '进度', '合成进度')).not.toBeNull()
      expect(notified).toEqual([child, parent])
      expect(await inbox.send({ ...child, runId: '未关联子运行' }, { parent: true }, '进度', '错误投递')).toBeNull()
      const { rows } = await sql<{ payload: Buffer }>`SELECT payload FROM agent_inbox_messages`.execute(db)
      expect(rows.every(row => !row.payload.includes(Buffer.from('合成')))).toBe(true)
    } finally { await initial.runtime.close() }
    const reopened = await openSqliteRuntime(path)
    try {
      const { db } = reopened.runtime
      const inbox = createAgentInbox(db, secret)
      expect(await inbox.send(parent, { childId: ids.childId }, '补充', '合成补充指令')).toEqual({ messageId: ids.messageId, run_id: child.runId })
      expect(await inbox.pending(parent)).toMatchObject([{ message: '合成进度' }])
      expect(await inbox.pending({ ...parent, runId: '后续父运行' })).toMatchObject([{ message: '合成进度' }])
      expect(await inbox.pending({ ...child, runId: '后续子运行' })).toEqual([])
      expect(await inbox.pending(child)).toMatchObject([{ id: ids.messageId, message: '合成补充指令' }])
      const leases = createSqliteAgentRunLeasePort(db)
      const lease = (await leases.acquire(child))!
      const store = createSqliteAgentRunStore(db, secret, { async writeHistory() { throw new Error('模拟写入回滚') } })
      try {
        const checkpoint = { identity: child, version: 0, sequence: 0, status: 'running', context: null, phase: 'idle' } as RunCheckpoint<unknown>
        await store.create(checkpoint, lease, [])
        const commit = { identity: child, expectedVersion: 0, lease, checkpoint: { ...checkpoint, version: 1 },
          events: [], interactionReceipt: null, inboxMessageIds: [ids.messageId] }
        await expect(store.commit({ ...commit, history: { outcome: 'success', context: {}, text: '' } })).rejects.toThrow('模拟写入回滚')
        expect(await inbox.pending(child)).toHaveLength(1)
        await store.commit({ ...commit, history: null })
        expect(await inbox.pending(child)).toEqual([])
        expect(await inbox.pending(parent)).toHaveLength(1)
      } finally { await leases.release(child, lease) }
    } finally { await reopened.runtime.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it('同短编号优先匹配父运行，状态快照隐藏工具输入、输出和交互引用', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-child-status-'))
  try {
    const path = join(directory, 'test.sqlite')
    const secret = '合成快照密钥'
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const { db } = runtime
      const session = await db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '合成父会话'))
      const first = { ownerId, sessionId: String(session.id), runId: 'first-parent-run' }
      const second = { ...first, runId: 'second-parent-run' }
      const deliveries = createSubagentDeliveryStore(db, secret, undefined, 'sqlite')
      const a = await deliveries.admit(first, 'first', 'first', { input: { task: '合成任务甲' }, modelIdentity: '合成模型' })
      const b = await deliveries.admit(second, 'second', 'second', { input: { task: '合成任务乙' }, modelIdentity: '合成模型' })
      await sql`UPDATE agent_subagent_deliveries SET child_id=${b.childId}
        WHERE owner_id=${ownerId} AND parent_session_id=${first.sessionId} AND parent_run_id=${first.runId} AND child_id=${a.childId}`.execute(db)
      const checkpoint = await initialCheckpoint(first)
      const service = createSubagentService({
        ...communicationPorts(db, secret),
        deliveries,
        async parentBinding(source) {
          return source.runId === 'revoked' ? null : { agentId: 'builtin:main', modelIdentity: '合成模型' }
        },
        childCheckpoints: {
          async read(execution) {
            const round = execution.runId === a.runId ? 3 : 7
            return {
              ...checkpoint,
              identity: execution,
              round,
              childFollowups: execution.runId === b.runId ? [{
                text: '补充要求', id: 'm1', round, displayIndex: 1, createdAt: '2026-01-01T00:00:01Z',
              }] : [],
              status: 'waiting',
              phase: 'tools',
              pending: { kind: 'question', id: '合成私密交互', toolCall: { id: 'secret', name: 'ask_user', input: {} } },
              displayTimeline: [0, 1].map(index => ({
                kind: 'tool', eventId: 'event-' + index, runId: execution.runId, roundId: execution.runId + ':' + round,
                sequence: index + 1, anchorMessageId: null, timelineOrder: null,
                createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:01Z',
                toolCallId: '合成私密工具-' + index, toolName: index ? 'shell' : 'mcp_private_tool',
                toolStatus: 'running', toolInput: '合成私密参数', toolResult: '合成私密输出',
              })),
            } as RunCheckpoint<unknown>
          },
        },
      })
      await expect(service.history(first, b.childId, 20))
        .resolves.toMatchObject({ rounds:[{ messages:[{ type:'message', role:'user', content:'合成任务甲' }], tool_summary: { total: 2, active: 2, unknown: 0, tools: [{ name: 'shell', count: 1 }, { name: 'tool', count: 1 }] } }], has_more: false, next_cursor: null })
      await expect(service.history(second, b.childId, 20))
        .resolves.toMatchObject({ rounds:[{ messages:[{ type:'message', role:'user', content:'合成任务乙' }, { role:'user', source:'parent_agent', message_id:'m1', content:'补充要求' }], tool_summary: { total: 2, active: 2, unknown: 0, tools: [{ name: 'shell', count: 1 }, { name: 'tool', count: 1 }] } }], has_more: false, next_cursor: null })
      const one = await service.inspectStatus(first, b.childId)
      expect(one).toMatchObject({ snapshot: {
        round: 3, status: 'waiting_input', phase: 'waiting', active_count: 2,
        pending_interaction: { kind: 'question', requires_owner: true },
      } })
      expect(JSON.stringify(one)).not.toMatch(/合成私密|mcp_private_tool/)
      await expect(service.inspectStatus(second, b.childId)).resolves.toMatchObject({ snapshot: { round: 7 } })
      await expect(service.inspectStatus({ ...first, ownerId: '22222222-2222-4222-8222-222222222222' }, b.childId))
        .rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
      await expect(service.inspectStatus({ ...first, runId: 'revoked' }, b.childId)).rejects.toMatchObject({ code: 'AGENT_UNAVAILABLE' })
    } finally { await runtime.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it('父子双向传递图片与文件，仅接收会话可转发副本，重放与越权不生成副本', async () => {
  const { createAgentInbox } = await import('@gugu/agent-store/subagent/inbox')
  const directory = await mkdtemp(join(tmpdir(), 'gugu-transfer-'))
  const path = join(directory, 'core.sqlite')
  await initializeSqlite(path)
  const { runtime, ownerId } = await openSqliteRuntime(path)
  const storage = { db: runtime.db, root: directory, backend: 'sqlite' as const }
  const abort = new AbortController().signal
  try {
    const session = await runtime.db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '测试父会话'))
    const parent = { ownerId, sessionId: String(session.id), runId: '测试父运行' }
    const deliveries = createSubagentDeliveryStore(runtime.db, '测试密钥', undefined, 'sqlite')
    const launch = await deliveries.admit(parent, '派单', '测试', { input: { task: '测试' }, modelIdentity: '测试模型' })
    const child = (await deliveries.childIdentity(parent, launch.runId))!
    const inbox = createAgentInbox(runtime.db, '测试密钥')
    const files = [transferSnapshot('说明.md', Buffer.from('仅作资料')),
      transferSnapshot('图.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=', 'base64'))]
    const send = (sender: typeof parent, data = files) => withTransferStorage(storage, ownerId, data, abort, attach =>
      inbox.send(sender, sender === parent ? { childId: launch.childId } : { parent: true }, '附件', '查收', false,
        subagentTransfer(storage, sender, data, attach, '查收')))
    expect(await send(parent)).toBeTruthy()
    expect(await send(parent)).toBeTruthy()
    const [received] = await inbox.pending(child)
    const content = transferContent(received!.message, received!.files)
    expect(JSON.stringify(content)).toContain('仅作资料')
    expect(content).toMatchObject([{ type: 'text' }, { type: 'attachment_ref', kind: 'image' }])
    const items = received!.files!.map(file => ({ attach_id: file.id }))
    const read = (identity: typeof parent) => readTransferFiles(items, async () => null, abort, { ...storage, identity, validateImage: async bytes => bytes.equals(Buffer.from(files[1]!.data, "base64")) })
    await expect(read(parent)).rejects.toThrow()
    await expect(read({ ...child, ownerId: crypto.randomUUID() })).rejects.toThrow()
    await expect(read(child)).resolves.toEqual(files)
    expect(await send(child, await read(child))).toBeTruthy()
    const [back] = await inbox.pending(parent)
    const inherited = (binding: typeof parent, identity = child) => readTransferFiles(
      [{ attach_id: back!.files![0]!.id }], async () => null, abort, { ...storage, identity, parent: binding })
    await expect(inherited(parent)).resolves.toEqual([files[0]])
    for (const binding of [{ ...parent, ownerId: crypto.randomUUID() }, { ...parent, runId: '旧轮' }, { ...parent, sessionId: '99999' }])
      await expect(inherited(binding)).rejects.toMatchObject({ code: 'attachment_unavailable' })
    await expect(inherited(parent, { ...child, runId: '旧子运行' })).rejects.toMatchObject({ code: 'attachment_unavailable' })
    await expect(readTransferFiles([{ path: '缺失.md' }], async () => null, abort))
      .rejects.toMatchObject({ index: 1, code: 'file_unavailable' })
    expect(back!.files![0]!.id).not.toEqual(items[0]!.attach_id)
    expect((await sql`SELECT attach_id FROM chat_attachments`.execute(runtime.db)).rows).toHaveLength(4)
    await expect(readTransferFiles([{ path: '../越界' }], async () => { throw new Error('不应读取') }, abort))
      .rejects.toThrow('无法传递')
    expect(() => transferSnapshot('伪装.png', Buffer.from('不是图片'))).toThrow()
    const stored = () => readdir(join(directory, '.chat_attachments')).then(entries => entries.sort())
    const original = await stored()
    await expect(withTransferStorage(storage, ownerId, files, abort, attach =>
      runtime.db.transaction().execute(async tx => {
        await subagentTransfer(storage, parent, files, attach, '回滚').save(tx, child)
        throw new Error('模拟提交前失败')
      }))).rejects.toThrow('模拟提交前失败')
    expect(await stored()).toEqual(original)
    expect(await deliveries.complete(parent, launch.runId, { status: 'completed', finalMessage: '完成' })).toBe(true)
    await expect(inherited(parent)).rejects.toMatchObject({ code: 'attachment_unavailable' })
    const next = { ...parent, runId: '后续父运行' }
    const follow = await withTransferStorage(storage, ownerId, files, abort, attach =>
      deliveries.continueChildSession(next, launch.childId, '续跑', { input: { task: '补充' }, modelIdentity: '测试模型' },
        subagentTransfer(storage, next, files, attach, '补充')))
    const current = (await deliveries.childIdentity(next, follow!.runId))!
    await expect(inherited(next, current)).resolves.toEqual([files[0]])
    await expect(inherited(parent, current)).rejects.toMatchObject({ code: 'attachment_unavailable' })
    await expect(read(current)).resolves.toEqual(files)
    const restored = await deliveries.readLaunch(next, follow!.runId)
    expect(restored?.input.files).toMatchObject([{ name: '说明.md' }, { name: '图.png', data: '' }])
    expect(restored?.input.files?.[1]?.id).not.toEqual(items[1]!.attach_id)
  } finally {
    await runtime.close()
    await rm(directory, { recursive: true, force: true })
  }
})

it('协作附件接受用户单文件上限，拒绝单项或整批多一字节，大文本不整份注入', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'transfer-limit-'))
  const path = join(dir, 'sample.bin')
  const signal = new AbortController().signal
  const read = async (name: string) => {
    const handle = await open(join(dir, name), 'r')
    return { handle, size: (await handle.stat()).size }
  }
  try {
    const file = await open(path, 'wx')
    try { await file.truncate(ATTACHMENT_MAX_BYTES) } finally { await file.close() }
    const one = await open(join(dir, 'one.bin'), 'wx')
    try { await one.writeFile('1') } finally { await one.close() }
    const items = [{ path: 'sample.bin' }]
    const [snapshot] = await readTransferFiles(items, read, signal)
    expect(Buffer.byteLength(snapshot!.data, 'base64')).toBe(ATTACHMENT_MAX_BYTES)
    await expect(readTransferFiles([{ path: 'one.bin' }, ...items], read, signal)).rejects.toMatchObject({ index: 2, code: 'attachment_too_large' })
    const larger = await open(path, 'a')
    try { await larger.writeFile('1') } finally { await larger.close() }
    await expect(readTransferFiles(items, read, signal)).rejects.toMatchObject({ index: 1, code: 'attachment_too_large' })
    const turn = await transferTurn({}, '资料', [{ attach_id: '0123456789abcdef', name: '资料', ext: 'txt',
      size: ATTACHMENT_MAX_BYTES, kind: 'text', mime: 'text/plain' }], async () => { throw new Error('不应读取大文本') })
    expect(JSON.stringify(turn)).toContain('0123456789abcdef')
  } finally { await rm(dir, { recursive: true, force: true }) }
}, 15000)

it('同一父运行连续交办保留子会话，重放、等待、取消和历史各自绑定原执行', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gugu-child-rounds-'))
  const path = join(dir, 'isolated.sqlite')
  await initializeSqlite(path)
  const { runtime, ownerId } = await openSqliteRuntime(path)
  try {
    const db = runtime.db
    const session = await db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '测试'))
    const parent = { ownerId, sessionId: String(session.id), runId: 'parent' }
    const later = { ...parent, runId: 'later' }
    const signal = new AbortController().signal
    const deliveries = createSubagentDeliveryStore(db, '测试', undefined, 'sqlite')
    let modelIdentity = '合成模型甲'
    const service = createSubagentService({ ...communicationPorts(db, '测试'), deliveries,
      parentBinding: async () => ({ agentId: 'builtin:main', modelIdentity }) })
    const { run } = await service.spawn(parent, 'init', 'searcher', { task: '第一问' }, signal)
    const id = run.childId
    const send = (call: string) => service.send(parent, call, id, call, signal)
    await expect(service.wait(later, id, signal)).rejects.toMatchObject({ code: 'WAIT_NOT_ALLOWED' })
    await expect(service.inspectStatus(later, id, true)).rejects.toMatchObject({ code: 'WAIT_NOT_ALLOWED' })
    await deliveries.complete(parent, run.runId, { status: 'completed', finalMessage: '第一答' })
    expect(await service.wait(later, id, signal)).toMatchObject({ run_id: run.runId, finalMessage: '第一答' })
    const changed = createSubagentService({ ...communicationPorts(db, '测试'), deliveries,
      parentBinding: async () => ({ agentId: 'builtin:main', modelIdentity: '合成模型', workspaceFingerprint: '其他工作区' }) })
    await expect(changed.send(later, 'blocked', id, '越界', signal)).rejects.toMatchObject({ code: 'AGENT_UNAVAILABLE' })
    const second = await send('第二问')
    if (!('run_id' in second) || typeof second.run_id !== 'string') throw new Error('缺少续聊回执')
    const key = await deliveries.readBackgroundWaitTarget(parent, id, second.run_id)
    expect(key?.deliveryKey).toBeTruthy()
    await db.transaction().execute(tx => registerBackgroundWait(tx, parent, {
      toolCallId: 'waiting', childParentRunId: parent.runId, childId: key!.deliveryKey!, deadlineMs: null,
    }))
    const now = Date.now()
    const group = {
      toolCallId: '混合等待', waitId: '组一', deadlineMs: now + 60000, mode: 'all', onInteraction: 'return',
      targets: [{ target: 'child:' + id, run_id: second.run_id }, { target: 'session:2147483649', delivery_id: '投递' }],
      bindings: { 'session:2147483649': '合成绑定' },
    } as const
    await db.transaction().execute(async tx => {
      await registerBackgroundWait(tx, parent, group)
      await registerBackgroundWait(tx, parent, { ...group, waitId: '组二', toolCallId: '超时', deadlineMs: now })
    })
    const flush = (time: number) => flushBackgroundWaits(db, ownerId, time, async (_tx, wake) => {
      expect(wake).toMatchObject(wake.toolCallId === '超时'
        ? { peer: { state: 'timed_out', timed_out: true } }
        : { peer: { state: 'ready', results: [{ run_id: second.run_id, status: 'completed' }, { status: 'completed' }] } })
    }, async ref => {
      expect(ref.target).toBe('session:2147483649')
      return 'completed'
    })
    expect(await flush(now)).toBe(1)
    await deliveries.complete(parent, second.run_id, { status: 'completed', finalMessage: '第二答' })
    modelIdentity = '合成模型乙'
    const third = await send('第三问')
    if (!('run_id' in third) || typeof third.run_id !== 'string') throw new Error('缺少续聊回执')
    expect(third.run_id).not.toBe(second.run_id)
    expect(await send('第二问')).toMatchObject({ replayed: true, run_id: second.run_id })
    expect(await deliveries.readLaunch(parent, third.run_id)).toMatchObject({ previousRunId: second.run_id, childId: id })
    expect(await deliveries.childIdentity(parent, third.run_id)).toMatchObject({ sessionId: (await deliveries.childIdentity(parent, run.runId))!.sessionId })
    expect(await service.wait(parent, id, signal)).toMatchObject({ run_id: third.run_id, status: 'queued' })
    expect(await db.transaction().execute(tx => claimBackgroundWait(tx, parent, 'waiting', Date.now())))
      .toMatchObject({ child_run_id: second.run_id, status: 'completed' })
    expect(await flush(now + 1100)).toBe(1)
    expect(await flush(now + 2200)).toBe(0)
    await expect(service.cancel(parent, id, undefined, second.run_id)).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
    expect(await service.wait(later, id, signal, second.run_id)).toMatchObject({ run_id: second.run_id, finalMessage: '第二答' })
    await expect(service.wait(later, id, signal, '无效运行')).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
    expect(await deliveries.readOutcomeByExecution(parent, second.run_id, id)).toMatchObject({ finalMessage: '第二答' })
    for (const other of [{ ...parent, sessionId: '999' }, { ...parent, ownerId: '22222222-2222-4222-8222-222222222222' }]) {
      expect(await deliveries.readOutcomeByExecution(other, second.run_id, id)).toBeNull()
      await expect(service.send(other, '第四问', id, '第四问', signal)).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
    }
    await deliveries.complete(parent, third.run_id, { status: 'failed', reasonCode: 'input_rejected' })
    expect(await service.wait(later, id, signal)).toMatchObject({ run_id: third.run_id, reasonCode: 'input_rejected' })
    await expect(send('第四问')).rejects.toMatchObject({ code: 'SESSION_NOT_RESUMABLE' })
    // 续聊后仍能单独查看旧执行，未知编号不得泄露当前轮次。
    expect(await service.history(parent, id, 20, undefined, second.run_id)).toMatchObject({
      run_id: third.run_id, rounds: [{ run_id: second.run_id }],
    })
    expect(await service.history(parent, id, 20, undefined, crypto.randomUUID())).toMatchObject({
      stale: true, status: 'unknown', rounds: [],
    })
    const page = await service.history(parent, id, 20)
    if (!('rounds' in page)) throw new Error('缺少历史轮次')
    expect(page.model).toEqual({ id: '合成模型乙', selection: 'inherited' })
    expect(page.rounds).toEqual(expect.arrayContaining([
      expect.objectContaining({ run_id: second.run_id, model: { id: '合成模型甲', selection: 'inherited' } }),
      expect.objectContaining({ run_id: third.run_id, model: { id: '合成模型乙', selection: 'inherited' } }),
    ]))
    expect((await service.list(parent)).runs).toEqual(expect.arrayContaining([
      expect.objectContaining({ runId: third.run_id, model: { id: '合成模型乙', selection: 'inherited' } }),
    ]))
    const history = JSON.stringify(page.rounds)
    for (const answer of ['第一答', '第二答']) expect(history.split(answer)).toHaveLength(2)
  } finally {
    await runtime.close()
    await rm(dir, { recursive: true, force: true })
  }
})
