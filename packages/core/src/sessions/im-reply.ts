import { sql, type Kysely } from 'kysely'
import { z } from 'zod'
import type { RunIdentity } from '@gugu/agent/models'
import { desktopImGroupRunEvent } from '../im/desktop-inbox.js'
import { desktopScheduleImConnection, desktopScheduleImTarget, desktopSchedulePrivateBinding } from '../tasks/desktop-im.js'
import { backgroundWaitAnchorKind } from '@gugu/subagent-store/wake-anchor'
import type { Database } from '../data/schema.js'

const destination = z.union([desktopSchedulePrivateBinding, desktopScheduleImTarget.options[1]])

// 来源必须是这次运行对应的真实收件事件。群聊身份按事件验证，不能沿用上一个发言人的权限。
export async function ownerImReplySource(db: Kysely<Database>, identity: RunIdentity,
  authorize: () => Promise<boolean>, resolve: () => Promise<unknown>) {
  if (!await authorize()) return null
  const parsed = destination.safeParse(await resolve())
  if (!parsed.success) return null
  const target = parsed.data
  const event = await desktopImGroupRunEvent(db, identity, 'active', target.chatType === 'group')
  const connectionId = desktopScheduleImConnection(target)
  const owner = identity.ownerId.toLowerCase().replaceAll('-', '')
  const session = Number(identity.sessionId)
  if (!event || event.platform !== target.platform || event.connectionId !== connectionId) {
    // 后台唤醒运行的锚点是系统消息，没有入站 IM 收件记录；仅在确认唤醒锚点且会话绑定仍匹配实时目标时复用授权。
    const { rows } = await sql`SELECT 1 FROM desktop_im_sessions im
      JOIN agent_sessions s ON s.id=im.session_id AND s.user_id=im.owner_id
      JOIN agent_messages m ON m.session_id=s.id AND m.run_id=${identity.runId}
        AND m.role='system' AND json_extract(m.content_json,'$.kind')=${backgroundWaitAnchorKind}
      WHERE im.owner_id=${owner} AND im.session_id=${session}
        AND im.platform=${target.platform} AND im.connection_id=${connectionId}
        AND coalesce(s.chat_type,'c2c')=${target.chatType}
      LIMIT 1`.execute(db)
    if (!rows.length) return null
  }
  const fallbackTitle = target.chatType === 'group' ? '主人发起的群聊任务' : '主人私聊'
  const { rows: titleRows } = await sql<{ title: string | null }>`SELECT title FROM agent_sessions
    WHERE id=${session} AND user_id=${owner} LIMIT 1`.execute(db)
  const sessionTitle = titleRows[0]?.title?.trim()
  return { session_id: session, title: sessionTitle || fallbackTitle }
}
