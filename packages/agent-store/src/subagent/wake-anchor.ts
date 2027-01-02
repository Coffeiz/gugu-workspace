import { sql, type Kysely } from 'kysely'
import { dataContext } from '@gugu/agent/shared/core-contracts'
import { databaseTime } from '@gugu/agent/shared/timestamps'
import type { Database } from '@gugu/database/schema'
import type { RunIdentity } from '@gugu/agent/models'
import { assertRunIdentity } from '@gugu/agent/harness/persistence/codec'
import type { SubagentDialect } from '@gugu/agent/subagent/state/common'

import { backgroundWaitAnchorKind } from '@gugu/agent/sessions/ingress'
export { backgroundWaitAnchorKind }

/** 宿主已锁定拥有者的会话并确认空闲后，登记只有内部运行使用的消息坐标。 */
export async function writeBackgroundWakeAnchor(tx: Kysely<Database>, identity: RunIdentity,
  sequence: number, now: string, backend: SubagentDialect, reportRun?: string) {
  assertRunIdentity(identity)
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new RangeError('内部唤醒序号无效')
  const owner = dataContext(identity.ownerId).ownerId
  const ownerKey = backend === 'sqlite' ? owner.replaceAll('-', '') : owner
  const metadata = JSON.stringify({ kind: backgroundWaitAnchorKind, reportRun })
  const contentJson = backend === 'postgres' ? sql`${metadata}::jsonb` : sql`${metadata}`
  const timestamp = databaseTime(now, backend)
  const createdAt = backend === 'postgres' ? sql`${timestamp}::timestamp` : sql`${timestamp}`
  const { rows: [row] } = await sql<{ id: number | string }>`
    INSERT INTO agent_messages (session_id,message_seq,role,content,content_json,created_at,run_id)
    SELECT id,${sequence},'system','',${contentJson},${createdAt},${identity.runId}
    FROM agent_sessions WHERE id=${identity.sessionId} AND user_id=${ownerKey}
      AND active_run_id IS NULL AND execution_state='idle' AND last_message_seq < ${sequence}
    RETURNING id
  `.execute(tx)
  return row ? Number(row.id) : null
}

/** 桌面端所有渠道共享。唤醒只能回复原入站消息，不能借用最近发言或降级为主动通知。 */
export async function readDesktopImDelivery(db: Kysely<Database>, ownerId: string, sessionId: number,
  runId: string, finalText?: string) {
  const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
  const { rows: [binding] } = await sql<{ platform: string; connection_id: string }>`
    SELECT im.platform,im.connection_id FROM desktop_im_sessions im
    JOIN agent_sessions s ON s.id=im.session_id AND s.user_id=im.owner_id
    WHERE im.owner_id=${owner} AND s.id=${sessionId} AND EXISTS (
      SELECT 1 FROM agent_messages m WHERE m.session_id=s.id AND m.run_id=${runId}
        AND m.role='system' AND json_extract(m.content_json,'$.kind')=${backgroundWaitAnchorKind}
    )`.execute(db)
  if (!binding) return null
  // 跨会话回报只进收件箱。唤醒轮次不得原样转发，独立汇总仍可回复原消息。
  if (finalText && (await sql`SELECT 1 FROM agent_inbox_deliveries d
    JOIN agent_messages m ON m.session_id=d.target_session_id AND m.id=d.message_id
    WHERE d.target_session_id=${sessionId} AND d.consumed_run_id=${runId}
      AND d.dispatch='reported'
      AND trim(m.content, char(9,10,13,32))=${finalText.trim()} LIMIT 1`.execute(db)).rows.length) return null
  const event = await originalDesktopImEvent(db, owner, sessionId, runId, binding)
  // 唤醒链若未回溯到 IM 入站消息（如桌面端发起的唤醒），跳过 IM 回推而不报错或借用最近发言。
  if (!event) return null
  return { kind: 'wake' as const, event }
}

/** 从已验证的来源运行开始，既支持直接入站，也支持连续后台唤醒。 */
export async function originalDesktopImEvent(db: Kysely<Database>, owner: string, sessionId: number,
  runId: string, binding: { platform: string; connection_id: string }) {
  const { rows: [origin] } = await sql<{ event_key: string; sealed_event: Buffer }>`
    WITH RECURSIVE chain(run_id) AS (
      SELECT ${runId}
      UNION
      SELECT json_extract(m.content_json,'$.reportRun') FROM chain p
      JOIN agent_messages m ON m.session_id=${sessionId} AND m.run_id=p.run_id
      WHERE m.role='system' AND json_extract(m.content_json,'$.kind')=${backgroundWaitAnchorKind}
    )
    SELECT i.event_key,i.sealed_event FROM chain p
    JOIN desktop_im_inbox i ON i.owner_id=${owner} AND i.session_id=${sessionId}
      AND i.platform=${binding.platform} AND i.connection_id=${binding.connection_id} AND i.run_id=p.run_id
    JOIN desktop_im_sessions im ON im.owner_id=i.owner_id AND im.session_id=i.session_id
      AND im.platform=i.platform AND im.connection_id=i.connection_id
    ORDER BY i.received_at DESC LIMIT 1`.execute(db)
  return origin ? {
    platform: binding.platform, connectionId: binding.connection_id, eventKey: origin.event_key,
    sealedEvent: origin.sealed_event.toString('base64'),
  } : null
}
