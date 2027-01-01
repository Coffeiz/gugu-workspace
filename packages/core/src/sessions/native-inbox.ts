import { createHash, randomUUID } from 'node:crypto'
import { sql, type Kysely } from 'kysely'
import type { Database } from '../data/schema.js'
import {
  createAgentInbox,
  createAgentInboxDecoder,
  inboxBatchSize,
  reportDelayMs,
  type AgentInboxRow,
} from '@gugu/subagent-store/inbox'
import { ownsDispatch, ownsSessionDispatch, withdrawalPending } from './cancellation.js'
import { bindCall, sessionReportRoute } from './reports.js'

type Frame = Record<string, unknown>
type Edge = {
  session_id: number
  target_session_id: number
  target_run_id: string
  message_id: number
  dispatch: string
  binding: string
  intent: string
  batch: string | null
  recipient_run_id: string
}
const offset = 2147483647
const conflict = { code: 'conflict', error: '投递身份或参数已变化，请重新核对会话' }
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
function receipt(row: Edge, replay = false) {
  return {
    target_session_id: row.target_session_id,
    delivery_id: row.target_run_id,
    message_id: row.message_id,
    ...(row.dispatch === 'reported' ? { tracking: false } : { run_id: row.target_run_id }),
    ...(replay ? { dispatch: 'replayed', original_dispatch: row.dispatch } : { dispatch: row.dispatch }),
  }
}

// 原生账本负责核对真实 Turn。先冻结批次，再跨进程派发，崩溃后沿用同一个请求键。
export async function nativeInbox(db: Kysely<Database>, ownerId: string, secret: string, input: Frame) {
  const owner = ownerId.replaceAll('-', '')
  const target = Number(input.target)
  const scope = sql`r.native_owner=${owner} AND r.target_session_id>${offset}`
  const pending = sql`r.dispatch IN ('queued','reported') AND r.consumed_run_id IS NULL`
  return db.transaction().execute(async (tx) => {
    if (input.op === 'counts') {
      const { rows } = await sql<{ target: number; total: number }>`SELECT r.target_session_id target,count(*) total
        FROM agent_inbox_deliveries r WHERE ${scope} AND ${pending} GROUP BY r.target_session_id`.execute(tx)
      return Object.fromEntries(rows.map((row) => [row.target, row.total]))
    }
    if (input.op === 'pending') {
      const { rows } = await sql<{
        target: number
      }>`SELECT DISTINCT r.target_session_id AS target FROM agent_inbox_deliveries r
        WHERE ${scope} AND ${pending}`.execute(tx)
      return { targets: rows.map((row) => row.target) }
    }
    if (input.op === 'local_cancel_policy') {
      const source = Number(input.source)
      if (!Number.isSafeInteger(target) || target < 1 || target > offset || source <= offset || typeof input.id !== 'string')
        throw new Error('撤回目标无效')
      return { ownDispatch: await ownsSessionDispatch(tx, 'sqlite', owner, source, target, input.id, input.queued === true) }
    }
    if (!Number.isSafeInteger(target) || target <= offset) throw new Error('原生目标无效')
    if (input.op === 'status' || input.op === 'cancel') {
      const id = String(input.id)
      const { rows } = await sql<Edge>`SELECT r.* FROM agent_inbox_deliveries r WHERE ${scope}
        AND r.target_session_id=${target} AND r.target_run_id=${id} LIMIT 2`.execute(tx)
      const row = rows[0]
      if (!row || rows.length !== 1) return {}
      const revision = digest(JSON.stringify([target, id, row.session_id, row.intent, row.dispatch, row.batch]))
      if (input.op === 'status') return { status: row.dispatch, revision, source: row.session_id, claimed: !!row.batch,
        ownDispatch: ownsDispatch(Number(input.source), rows, row.dispatch === 'queued') }
      if (row.dispatch !== 'queued' || row.batch || revision !== input.revision) return conflict
      const changed = await sql`UPDATE agent_inbox_deliveries SET dispatch='cancelled' WHERE target_run_id=${id}
        AND target_session_id=${target} AND native_owner=${owner} AND dispatch='queued' AND batch IS NULL RETURNING inbox_id`.execute(
        tx,
      )
      if (!changed.rows.length) return conflict
      await sql`DELETE FROM agent_inbox_messages WHERE owner_id=${ownerId} AND message_id=${'native:' + id}`.execute(tx)
      return { changed: true, state: 'removed', status: 'cancelled', delivery_id: id, run_id: null }
    }
    if (input.op === 'settle') {
      if (typeof input.batch !== 'string') throw new Error('批次无效')
      const result = await sql<{ inbox_id: string }>`UPDATE agent_inbox_deliveries AS r SET
          dispatch=CASE WHEN ${input.cancel === true ? 1 : 0}=1 THEN 'cancelled'
            WHEN dispatch='reported' THEN 'reported' ELSE 'started' END,
          consumed_run_id=batch,wake_at_ms=NULL
        WHERE ${scope} AND ${pending} AND target_session_id=${target} AND batch=${input.batch}
        RETURNING inbox_id`.execute(tx)
      if (result.rows.length)
        await sql`DELETE FROM agent_inbox_messages WHERE owner_id=${ownerId}
        AND message_id IN (${sql.join(result.rows.map((row) => row.inbox_id))})`.execute(tx)
      return {}
    }
    if (input.op === 'claim') {
      const {
        rows: [first],
      } = await sql<Edge & { wake_at_ms: number }>`SELECT r.*,m.recipient_run_id FROM agent_inbox_deliveries r
        JOIN agent_inbox_messages m ON m.message_id=r.inbox_id AND m.owner_id=${ownerId}
        WHERE ${scope} AND ${pending} AND r.target_session_id=${target}
        ORDER BY r.message_id LIMIT 1`.execute(tx)
      if (!first || first.wake_at_ms > Date.now() || (input.reconcile && !first.batch)) return {}
      if (!first.batch && first.dispatch === 'queued' && await withdrawalPending(tx, owner, target, first.target_run_id)) return {}
      const batch = first.batch ?? first.target_run_id
      if (!first.batch) {
        const merge =
          first.dispatch === 'reported'
            ? sql`r.dispatch='reported' AND m.recipient_run_id=${first.recipient_run_id} AND r.binding=${first.binding}`
            : sql`r.target_run_id=${batch}`
        await sql`UPDATE agent_inbox_deliveries SET batch=${batch} WHERE inbox_id IN (
          SELECT r.inbox_id FROM agent_inbox_deliveries r JOIN agent_inbox_messages m ON m.message_id=r.inbox_id
          WHERE ${scope} AND ${pending} AND r.target_session_id=${target} AND r.batch IS NULL AND ${merge}
          ORDER BY r.message_id LIMIT ${inboxBatchSize})`.execute(tx)
      }
      const { rows } = await sql<AgentInboxRow & { recipient_run_id: string; revoked: number }>`SELECT m.*,
        r.im_binding IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM desktop_im_sessions im JOIN agent_sessions s ON s.id=im.session_id AND s.user_id=im.owner_id
          WHERE im.session_id=r.session_id AND im.owner_id=r.native_owner
            AND r.im_binding=json_array(im.platform,im.connection_id,s.chat_type)
        ) AS revoked FROM agent_inbox_messages m
        JOIN agent_inbox_deliveries r ON m.message_id=r.inbox_id WHERE ${scope} AND ${pending}
        AND r.batch=${batch} AND m.owner_id=${ownerId} AND r.target_session_id=${target} ORDER BY m.sequence`.execute(
        tx,
      )
      if (rows.some((row) => row.revoked)) return { batch, revoked: true }
      const decode = createAgentInboxDecoder(secret)
      const messages = rows.map((row) =>
        JSON.parse(decode({ ownerId, sessionId: String(target), runId: row.recipient_run_id }, row).message),
      )
      return {
        batch,
        binding: first.binding,
        messages,
        report: first.dispatch === 'reported' ? first.recipient_run_id : null,
      }
    }
    const source = Number(input.source)
    const key = input.key
    if (typeof key !== 'string' || !key || !Number.isSafeInteger(source) || source <= 0 || source === target)
      throw new Error('来源无效')
    const {
      rows: [old],
    } = await sql<Edge>`SELECT r.* FROM agent_inbox_calls c JOIN agent_inbox_deliveries r
      ON c.session_id=r.session_id AND c.target_run_id=r.target_run_id WHERE ${scope}
      AND c.session_id=${source} AND c.round_id='native' AND c.tool_call_id=${key}
      ${input.op === 'receipt' && typeof input.run === 'string' ? sql`AND c.run_id=${input.run}` : sql``}`.execute(tx)
    if (input.op === 'receipt') return old && old.target_session_id === target ? receipt(old, true) : {}
    const { message, run, binding, origin } = input
    if (
      input.op !== 'stage' ||
      typeof run !== 'string' ||
      !run ||
      typeof message !== 'string' ||
      !message.trim() ||
      typeof binding !== 'string' ||
      !binding ||
      !origin ||
      (origin as Frame).sessionNumber !== source
    )
      throw new Error('无效投递')
    const intent = digest(JSON.stringify([target, run, message, ...(input.files ? [input.files] : [])]))
    if (old) return old.intent === intent ? receipt(old, true) : conflict
    const sender = { ownerId, sessionId: String(source), runId: run, roundId: 'native' }
    if (source <= offset) {
      const check = await sql`SELECT 1 FROM agent_sessions WHERE id=${source} AND user_id=${owner}`.execute(tx)
      if (!check.rows.length) return conflict
    }
    const route = await sessionReportRoute(tx, sender, target)
    const {
      rows: [same],
    } = await sql<Edge>`SELECT r.* FROM agent_inbox_deliveries r WHERE ${scope}
      AND r.session_id=${source} AND r.intent=${intent} AND r.dispatch!='cancelled' LIMIT 1`.execute(tx)
    if (same) {
      await bindCall(tx, sender, key, target, same.message_id, same.target_run_id)
      return receipt(same, true)
    }
    if (input.queue !== true) {
      const waiting = await sql`SELECT 1 FROM agent_inbox_deliveries r WHERE ${scope} AND ${pending}
        AND r.target_session_id=${target} LIMIT 1`.execute(tx)
      if (input.busy || waiting.rows.length) return { code: 'busy', error: '目标会话忙碌，消息未投递' }
    }
    const id = randomUUID()
    const inbox = 'native:' + id
    const recipient = route?.recipient ?? { ownerId, sessionId: String(target), runId: id }
    const seq = await createAgentInbox(tx, secret).enqueueSession(
      tx,
      sender,
      recipient,
      inbox,
      JSON.stringify({ origin, message, files: input.files, sourceBinding: input.sourceBinding }),
    )
    const {
      rows: [saved],
    } = await sql<Edge>`INSERT INTO agent_inbox_deliveries
      (session_id,run_id,target_session_id,message_id,target_run_id,dispatch,inbox_id,wake_at_ms,native_owner,binding,intent,im_binding)
      VALUES(${source},${run},${target},${seq},${id},${route ? 'reported' : 'queued'},${inbox},
        ${route ? Date.now() + reportDelayMs : null},${owner},${binding},${intent},(SELECT json_array(im.platform,im.connection_id,s.chat_type)
        FROM desktop_im_sessions im JOIN agent_sessions s ON s.id=im.session_id AND s.user_id=im.owner_id
        WHERE im.session_id=${source} AND im.owner_id=${owner})) RETURNING *`.execute(tx)
    await bindCall(tx, sender, key, target, seq, id)
    return receipt(saved!)
  })
}
