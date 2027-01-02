import { sql, type Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
import { dataContext, CoreError } from '../contracts/index.js'
import { resetAgentSessionContext, type ResetRunState } from './delete-data.js'

/** 事务内校验当前 IM 连接与群发言人，不接受任意会话重置。 */
export function resetOwnedImContext(resetRunState: ResetRunState, db: Kysely<Database>, ownerId: string, id: number, fields: Record<string, unknown>) {
  const owner = ownerId.replaceAll('-', '')
  const { imPlatform, imConnectionId, imGroupSenderId } = fields as Record<string, string | undefined>
  return db.transaction().execute(async tx => {
    const scope = imGroupSenderId
      ? sql`s.chat_type='group' AND s.platform_user_id=${imGroupSenderId}`
      : sql`COALESCE(s.chat_type,'c2c')='c2c'`
    const match = await sql`SELECT 1 FROM desktop_im_sessions im
      JOIN agent_sessions s ON s.id=im.session_id AND s.user_id=im.owner_id
      WHERE im.owner_id=${owner} AND s.id=${id} AND im.platform=${imPlatform}
        AND im.connection_id=${imConnectionId} AND ${scope}`.execute(tx)
    if (!match.rows.length) throw new CoreError('not_found', '会话不存在')
    return resetAgentSessionContext(resetRunState, tx, 'sqlite', ownerId, id)
  })
}

export async function assertScheduledEventActive(db: Kysely<Database>, ownerId: string, event: number) {
  const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
  const { rows } = await sql`SELECT 1 FROM calendar_events WHERE id=${event}
    AND user_id=${owner} AND deleted_at IS NULL`.execute(db)
  if (!rows.length) throw new CoreError('conflict', '活动已删除或不可用')
}

export async function readTraceMetadata(db: Kysely<Database>, ownerId: string, sessionId: string) {
  const id = Number(sessionId)
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== sessionId) return undefined
  const owner = ownerId.replaceAll('-', '')
  const { rows: [session] } = await sql<{ title: string | null; platform: string | null }>`
    SELECT s.title, im.platform FROM agent_sessions s
    LEFT JOIN desktop_im_sessions im ON im.session_id = s.id AND im.owner_id = s.user_id
    WHERE s.id = ${id} AND s.user_id = ${owner}
  `.execute(db)
  if (!session) return undefined
  const platform = session.platform
  return { title: session.title?.trim() || undefined,
    imPlatform: platform && ['feishu', 'qq', 'wechat', 'telegram'].includes(platform) ? platform : undefined }
}
