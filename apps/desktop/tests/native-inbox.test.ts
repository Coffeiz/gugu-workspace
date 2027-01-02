import { transferSnapshot, readTransferFiles } from '@gugu/core/host/sessions'
import { expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from '../../../packages/core/node_modules/kysely/dist/index.js'
import { initializeSqlite, openSqliteRuntime } from '@gugu/core/data'
import { createAgentInbox } from '@gugu/agent-store/subagent/inbox'
import { loadSqliteAgentRunSecret } from '@gugu/agent-host/sqlite/secret'
import { readDesktopImDelivery } from '@gugu/agent-store/subagent/ports'
import { createDesktopAgentSession } from '@gugu/core/host/sessions'
import { nativeInbox } from '@gugu/agent-store/sessions/native-inbox'
import { createDesktopSessionDelivery } from '../src/main/modules/agent/sessions/session-delivery.js'

const first = 2147483648,
  second = first + 1
it('跨驱动派发、合并、领取重放、多轮委派、撤回及本机消费使用同一收件箱', async () => {
  const root = await mkdtemp(join(tmpdir(), 'native-inbox-'))
  const path = join(root, 'core.db')
  await initializeSqlite(path)
  const { runtime, ownerId } = await openSqliteRuntime(path)
  const { db } = runtime
  try {
    const secret = await loadSqliteAgentRunSecret(db, path)
    const session = await db.transaction().execute((tx) => createDesktopAgentSession(tx, ownerId, '合成来源'))
    const call = (input: Record<string, unknown>) =>
      nativeInbox(db, ownerId, secret, input) as Promise<Record<string, unknown>>
    const stage = (source: number, target: number, run: string, key: string, message = key) =>
      call({
        op: 'stage',
        source,
        target,
        run,
        key,
        message,
        binding: 'scope',
        origin: { sessionNumber: source },
        queue: true,
      })
    const settle = async (target: number) => {
      const batch = await call({ op: 'claim', target })
      expect(batch.batch).toBeTruthy()
      expect(await call({ op: 'claim', target })).toEqual(batch)
      await call({ op: 'settle', target, batch: batch.batch })
      return batch
    }
    const task = await stage(session.id, first, 'main', 'task')
    expect(await stage(session.id, first, 'main', 'task')).toMatchObject({ dispatch: 'replayed' })
    expect(await stage(session.id, first, 'main', 'task', '其他')).toMatchObject({ code: 'conflict' })
    expect((await settle(first)).batch).toBe(task.delivery_id)
    const run = String(task.delivery_id)
    const nested = await stage(first, second, run, 'nested')
    await settle(second)
    const local = createDesktopSessionDelivery(
      db,
      () => {},
      undefined,
      { secret, wake() {} },
      { title: '合成来源', driver: 'Codex' },
      root,
    )
    const send = (id: number, r: string) =>
      local.sessionSend.commit(
        { ownerId, sessionId: String(id), roundId: 'native', runId: r },
        { session_id: session.id, message: '合成结果', if_busy: 'queue' },
        { toolCallId: 'back', files: [transferSnapshot('报告.md', Buffer.from('合成附件'))] },
        new AbortController().signal,
      )

    for (const key of ['一', '二', '三', '四'])
      expect(await stage(second, first, String(nested.delivery_id), key)).toMatchObject({ dispatch: 'reported' })
    expect(await call({ op: 'claim', target: first })).toEqual({})
    await sql`UPDATE agent_inbox_deliveries SET wake_at_ms=0 WHERE dispatch='reported'`.execute(db)
    const summary = await settle(first)
    expect(summary.messages).toHaveLength(4)
    expect(await stage(first, second, String(summary.batch), '补测')).toMatchObject({ dispatch: 'queued' })
    await settle(second)
    expect(await send(first, run)).toMatchObject({ value: { dispatch: 'reported' } })
    expect(
      await createAgentInbox(db, secret).pending({ ownerId, sessionId: String(session.id), runId: 'main' }),
    ).toHaveLength(1)
    const recipient = { ownerId, sessionId: String(session.id), runId: 'main' }
    const [received] = await createAgentInbox(db, secret).pending(recipient)
    expect(received!.files).toMatchObject([{ name: '报告.md' }])
    const [copy] = await readTransferFiles([{ attach_id: received!.files![0]!.id }], async () => null,
      new AbortController().signal, { db, root, identity: recipient, backend: 'sqlite' })
    expect(Buffer.from(copy!.data, 'base64').toString()).toBe('合成附件')
    expect(await send(second, String(nested.delivery_id))).toMatchObject({ value: { dispatch: 'queued' } })
    expect(await send(first, 'independent')).toMatchObject({ value: { dispatch: 'queued' } })
    const queued = await stage(first, second, 'new', '撤回')
    const query = { target: second, id: queued.delivery_id }
    const { revision } = await call({ ...query, op: 'status' })
    // 撤回确认与后台轮询并发。此前在主人阅读确认卡期间队首仍然会被领取。
    const owner = ownerId.replaceAll('-', '')
    const hold = async (delivery: unknown) => {
      const control = JSON.stringify({ action: 'cancel', run_id: delivery, session_id: second })
      const digest = createHash('sha256').update(JSON.stringify([true, control])).digest('hex')
      await sql`UPDATE desktop_agent_confirmation_intents SET targets_digest=${digest},expires_at=${Date.now()+60000}
        WHERE run_id='withdraw'`.execute(db)
    }
    await sql`INSERT INTO agent_run_checkpoints(user_id,session_id,run_id,version,sequence,status,phase,nonce,payload)
      VALUES(${owner},${session.id},'withdraw',0,0,'waiting','tools',X'00',X'00')`.execute(db)
    await sql`INSERT INTO desktop_agent_confirmation_intents
      (user_id,session_id,run_id,interaction_id,intent_id,operation_id,round_id,tool_call_id,tool_name,
       input_digest,action,targets_digest,versions_digest,authorization_epoch,expires_at)
      VALUES(${owner},${session.id},'withdraw','prompt','intent','op','1','call','agent_set',
        'input','agent_set','target','version','epoch',0)`.execute(db)
    await hold(queued.delivery_id)
    expect(await call({ op: 'claim', target: second })).toEqual({})
    await stage(second, first, 'other-run', '其他目标')
    await settle(first)
    await sql`UPDATE desktop_agent_confirmation_intents SET receipt_id='approved',claimed_at=1 WHERE run_id='withdraw'`.execute(db)
    expect(await call({ op: 'claim', target: second })).toEqual({})
    expect(await call({ ...query, op: 'cancel', revision: '过期' })).toHaveProperty('error')
    expect(await call({ ...query, op: 'cancel', revision })).toMatchObject({ status: 'cancelled' })
    const expired = await stage(first, second, 'later', '超时释放')
    await hold(expired.delivery_id)
    expect(await call({ op: 'claim', target: second })).toEqual({})
    await sql`UPDATE desktop_agent_confirmation_intents SET expires_at=0 WHERE run_id='withdraw'`.execute(db)
    expect((await settle(second)).batch).toBe(expired.delivery_id)
    expect(await call({ op: 'pending' })).toEqual({ targets: [] })
    for (const kind of ['c2c', 'group']) {
      const im = await db.transaction().execute((tx) => createDesktopAgentSession(tx, ownerId, '合成聊天'))
      await sql`UPDATE agent_sessions SET source='qq',chat_type=${kind} WHERE id=${im.id}`.execute(db)
      await sql`INSERT INTO desktop_im_sessions(owner_id,platform,connection_id,session_id)
        VALUES(${ownerId.replaceAll('-', '')},'qq',${kind},${im.id})`.execute(db)
      const ownerKey = ownerId.replaceAll('-', '')
      for (const run of ['im-run', 'im-later']) {
        await sql`INSERT INTO desktop_im_inbox(owner_id,platform,connection_id,event_key,sealed_event,received_at,session_id,run_id,state)
          VALUES(${ownerKey},'qq',${kind},${run},${Buffer.from('synthetic')},CURRENT_TIMESTAMP,${im.id},${run},'completed')`.execute(db)
      }
      const req = await stage(im.id, first, 'im-run', '请求' + kind)
      await settle(first)
      const answer = (runId: string, key: string) =>
        local.sessionSend.commit(
          { ownerId, sessionId: String(first), roundId: 'native', runId },
          { session_id: im.id, message: key, if_busy: 'queue' },
          { toolCallId: key },
          new AbortController().signal,
        )
      expect(await answer('wrong', '拒绝')).toMatchObject({ successful: false })
      // 私聊与群聊均只写内部收件箱，重放既不生成第二份回报，也不领取平台出站。
      for (const text of ['通过', '不确定']) {
        const report = await answer(String(req.delivery_id), text)
        expect(report).toMatchObject({ successful: true, value: { dispatch: 'reported', tracking: false } })
        expect(report).not.toHaveProperty('value.im_delivery')
        const replay = await answer(String(req.delivery_id), text)
        expect(replay).toMatchObject({ value: { dispatch: 'replayed', original_dispatch: 'reported' } })
        expect(replay).not.toHaveProperty('value.im_delivery')
      }
      expect(await createAgentInbox(db, secret).pending({ ownerId, sessionId: String(im.id), runId: 'im-run' })).toHaveLength(2)
      expect((await sql`SELECT 1 FROM agent_session_notifications WHERE session_id=${im.id} AND event='im_reply'`.execute(db)).rows).toEqual([])
      await sql`INSERT INTO agent_messages(session_id,message_seq,role,content,content_json,run_id,created_at)
        VALUES(${im.id},99,'system','','{"kind":"subagent_background_wake","reportRun":"im-run"}','wake',CURRENT_TIMESTAMP)`.execute(db)
      await sql`UPDATE agent_inbox_deliveries SET consumed_run_id='wake'
        WHERE target_session_id=${im.id} AND dispatch='reported'`.execute(db)
      expect(await readDesktopImDelivery(db, ownerId, im.id, 'wake', '通过')).toBeNull()
      expect(await readDesktopImDelivery(db, ownerId, im.id, 'wake', '不确定')).toBeNull()
      expect(await readDesktopImDelivery(db, ownerId, im.id, 'wake', '  通过\n')).toBeNull()
      expect(await readDesktopImDelivery(db, ownerId, im.id, 'wake', '新的汇总')).toMatchObject({
        kind: 'wake', event: { eventKey: 'im-run' },
      })
      const delayed = await stage(im.id, first, 'im-next', '延后' + kind)
      await sql`UPDATE desktop_im_sessions SET connection_id=${kind + '-new'} WHERE session_id=${im.id}`.execute(db)
      expect(await call({ op: 'claim', target: first })).toEqual({ batch: delayed.delivery_id, revoked: true })
      await call({ op: 'settle', target: first, batch: delayed.delivery_id, cancel: true })
      expect(await answer(String(req.delivery_id), '变更')).toMatchObject({ successful: false })
    }
  } finally {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  }
})
