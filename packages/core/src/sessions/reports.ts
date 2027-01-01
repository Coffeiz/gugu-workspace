import type { TransferFile } from '@gugu/agent/attachments/transfer'
import { transferDigest } from '../attachments/transfer.js'
import { PostgresAdapter, sql, type Kysely } from 'kysely'
import type { RunIdentity } from '@gugu/agent/models'
import type { Database } from '../data/schema.js'
import { createAgentInbox, reportDelayMs } from '@gugu/subagent-store/inbox'

type Db = Kysely<Database>

const isPostgres = (db: Db) => {
  const adapter = db.getExecutor()?.adapter
  return adapter instanceof PostgresAdapter || adapter?.supportsTransactionalDdl === true
}

// 只认宿主签发的反向投递关系。回报本身不签发新的任务，也不给发送者原运行的控制权。
export async function sessionReportRoute(tx: Db, sender: RunIdentity, target: number) {
  const owner = sender.ownerId.replaceAll('-', '')
  const native = !isPostgres(tx)
  const source = native
    ? sql`(r.native_owner=${owner} OR (r.native_owner IS NULL AND a.user_id=${owner}))`
    : sql`replace(CAST(a.user_id AS text),'-','')=${owner}`
  const {
    rows: [row],
  } = await sql<{ run_id: string }>`
    SELECT r.run_id FROM agent_inbox_deliveries r
    LEFT JOIN agent_sessions a ON a.id=r.session_id
    WHERE ${source}
      AND (${native ? sql`r.target_session_id>2147483647 OR` : sql``} EXISTS (
        SELECT 1 FROM agent_sessions dest WHERE dest.id=r.target_session_id
        AND replace(CAST(dest.user_id AS text),'-','')=${owner}))
      AND r.session_id=${target} AND r.target_session_id=${Number(sender.sessionId)}
      AND r.dispatch IN ('started','queued') AND r.target_run_id=${sender.runId}
    LIMIT 1`.execute(tx)
  if (!row) return null
  return { recipient: { ownerId: sender.ownerId, sessionId: String(target), runId: row.run_id } } as const
}

type Sender = RunIdentity & { roundId: string }
type Delivery = { message_id: number; target_run_id: string; dispatch: string }

export async function bindCall(
  tx: Db,
  sender: Sender,
  call: string,
  target: number,
  message: number,
  delivery: string,
) {
  await sql`INSERT INTO agent_inbox_calls(session_id,run_id,round_id,tool_call_id,target_session_id,message_id,target_run_id)
    VALUES (${Number(sender.sessionId)},${sender.runId},${sender.roundId},${call},${target},${message},${delivery})`.execute(
    tx,
  )
}

export async function saveInboxDelivery(
  tx: Db,
  sender: Sender,
  call: string,
  target: number,
  message: number,
  delivery: string,
  dispatch: 'started' | 'queued' | 'reported',
) {
  const report = dispatch === 'reported'
  const external = Number(sender.sessionId) > 2147483647 && !isPostgres(tx)
  await sql`INSERT INTO agent_inbox_deliveries
    (session_id,run_id,target_session_id,message_id,target_run_id,dispatch,inbox_id,wake_at_ms${external ? sql`,native_owner` : sql``})
    VALUES (${Number(sender.sessionId)},${sender.runId},${target},${message},${delivery},${dispatch},
      ${report ? 'report:' + delivery : null},${report ? Date.now() + reportDelayMs : null}${external ? sql`,${sender.ownerId.replaceAll('-', '')}` : sql``})`.execute(
    tx,
  )
  await bindCall(tx, sender, call, target, message, delivery)
}

export async function inboxReceipt(db: Db, sender: Sender, call: string, target: number, text?: string, files?: TransferFile[]) {
  const external = Number(sender.sessionId) > 2147483647 && !isPostgres(db)
  const {
    rows: [prior],
  } = await sql<Delivery & { same_payload: boolean | number }>`
    SELECT r.message_id,r.target_run_id,r.dispatch,
      (r.target_session_id=${target} AND ${text === undefined ? sql`TRUE` : sql`m.content=${text} AND coalesce(m.content_json->0->>'transfer_digest','')=${transferDigest(files) ?? ''}`}) AS same_payload
    FROM agent_inbox_calls c JOIN agent_inbox_deliveries r ON r.session_id=c.session_id AND r.target_run_id=c.target_run_id
    LEFT JOIN agent_sessions s ON s.id=c.session_id
    LEFT JOIN agent_messages m ON m.session_id=r.target_session_id AND m.id=r.message_id
    WHERE ${external ? sql`r.native_owner` : sql`replace(CAST(s.user_id AS text),'-','')`}=${sender.ownerId.replaceAll('-', '')}
      AND c.session_id=${Number(sender.sessionId)} AND c.run_id=${sender.runId}
      AND c.round_id=${sender.roundId} AND c.tool_call_id=${call}`.execute(db)
  return prior
}

export async function prepareInboxDelivery(tx: Db, sender: Sender, call: string, target: number, message: string, files?: TransferFile[]) {
  const prior = await inboxReceipt(tx, sender, call, target, message, files)
  if (prior) return prior.same_payload ? { replay: prior } : { error: '同一调用已绑定其他投递参数', code: 'conflict' }
  const route = await sessionReportRoute(tx, sender, target)
  const external = Number(sender.sessionId) > 2147483647 && !isPostgres(tx)
  const recent =
    isPostgres(tx)
      ? sql`m.created_at > clock_timestamp() - interval '10 minutes'`
      : sql`julianday(m.created_at)>julianday('now','-10 minutes')`
  const {
    rows: [duplicate],
  } = await sql<Delivery>`SELECT r.message_id,r.target_run_id,r.dispatch
    FROM agent_inbox_deliveries r JOIN agent_messages m ON m.id=r.message_id AND m.session_id=r.target_session_id
    LEFT JOIN agent_sessions a ON a.id=r.session_id JOIN agent_sessions b ON b.id=r.target_session_id
      AND b.user_id=${external ? sql`r.native_owner` : sql`a.user_id`}
    WHERE r.session_id=${Number(sender.sessionId)} AND r.target_session_id=${target}
      AND replace(CAST(b.user_id AS text),'-','')=${sender.ownerId.replaceAll('-', '')}
      AND ${route ? sql`r.dispatch='reported' AND r.run_id=${sender.runId}` : sql`r.dispatch IN ('started','queued')`}
      ${isPostgres(tx) || route ? sql`` : sql`AND NOT EXISTS (
        SELECT 1 FROM agent_run_controls c WHERE c.user_id=b.user_id AND c.session_id=r.target_session_id
          AND c.run_id=r.target_run_id AND c.startup_failed=1)`}
      AND m.origin='agent' AND m.content=${message} AND coalesce(m.content_json->0->>'transfer_digest','')=${transferDigest(files) ?? ''} AND ${recent}
    ORDER BY m.id DESC LIMIT 1`.execute(tx)
  if (!duplicate) return { recipient: route?.recipient }
  await bindCall(tx, sender, call, target, Number(duplicate.message_id), duplicate.target_run_id)
  return { replay: duplicate }
}

export async function saveSessionReport(
  tx: Db,
  secret: string,
  sender: Sender,
  recipient: RunIdentity,
  toolCallId: string,
  messageId: number,
  deliveryId: string,
  message: string,
  files?: TransferFile[],
) {
  await createAgentInbox(tx, secret).enqueueReport(tx, sender, recipient, deliveryId, message, files)
  await saveInboxDelivery(tx, sender, toolCallId, Number(recipient.sessionId), messageId, deliveryId, 'reported')
  return { dispatch: 'reported' as const, message_id: messageId, delivery_id: deliveryId, tracking: false }
}

// 与消费检查点同事务记录实际处理回报的运行；不改原始投递 ID。
export async function bindConsumedReports(tx: Db, identity: RunIdentity, ids: string[]) {
  const reports = ids.filter((id) => id.startsWith('report:'))
  if (!reports.length) return
  const bound = await sql`UPDATE agent_inbox_deliveries SET consumed_run_id=${identity.runId},wake_at_ms=NULL
    WHERE target_session_id=${Number(identity.sessionId)} AND dispatch='reported'
      AND consumed_run_id IS NULL AND inbox_id IN (${sql.join(reports)}) AND EXISTS (SELECT 1 FROM agent_sessions s
        WHERE s.id=agent_inbox_deliveries.target_session_id AND replace(CAST(s.user_id AS text),'-','')=${identity.ownerId.replaceAll('-', '')})
    RETURNING inbox_id`.execute(tx)
  if (bound.rows.length !== reports.length) throw new Error('回报消费记录不一致')
}
