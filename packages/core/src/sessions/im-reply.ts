import { sql, type Kysely } from 'kysely'
import { z } from 'zod'
import type { RunIdentity } from '@gugu/agent/models'
import { desktopImGroupRunEvent } from '../im/desktop-inbox.js'
import { desktopScheduleImConnection, desktopScheduleImTarget, desktopSchedulePrivateBinding } from '../tasks/desktop-im.js'
import type { Database } from '../data/schema.js'

const destination = z.union([desktopSchedulePrivateBinding, desktopScheduleImTarget.options[1]])
export type ImReplyTarget = z.infer<typeof destination>

// 来源必须是这次运行对应的真实收件事件。群聊身份按事件验证，不能沿用上一个发言人的权限。
export async function ownerImReplySource(db: Kysely<Database>, identity: RunIdentity,
  authorize: () => Promise<boolean>, resolve: () => Promise<unknown>) {
  if (!await authorize()) return null
  const parsed = destination.safeParse(await resolve())
  if (!parsed.success) return null
  const target = parsed.data
  const event = await desktopImGroupRunEvent(db, identity, 'active', target.chatType === 'group')
  if (!event || event.platform !== target.platform || event.connectionId !== desktopScheduleImConnection(target)) return null
  return { session_id: Number(identity.sessionId), title: target.chatType === 'group' ? '主人发起的群聊任务' : '主人私聊', replyTarget: target }
}

const input = z.strictObject({
  source: z.number().int().positive().max(2147483647),
  external: z.number().int().min(2147483648).max(Number.MAX_SAFE_INTEGER),
  delivery: z.string().min(1).max(256),
  target: destination,
  text: z.string().trim().min(1).max(4000),
})

// 只接受宿主从本轮回信通道传入的目标。收据不存正文，结果不明时也不再次投递。
export async function deliverImReply(db: Kysely<Database>, ownerId: string, params: unknown,
  send: (payload: Record<string, unknown>) => Promise<unknown>) {
  const parsed = input.safeParse(params)
  if (!parsed.success) return 'unavailable'
  const { source, external, delivery, target, text } = parsed.data
  const connection = desktopScheduleImConnection(target)
  const owner = ownerId.toLowerCase().replaceAll('-', '')
  const claim = await sql`INSERT INTO agent_session_notifications(session_id,delivery_id,event,state,due)
    SELECT t.session_id,t.delivery_id,'im_reply','sending',${Date.now()+60000}
    FROM agent_session_tracking t JOIN agent_sessions s ON s.id=t.session_id
    JOIN desktop_im_sessions im ON im.session_id=s.id AND im.owner_id=s.user_id
    WHERE t.session_id=${source} AND t.delivery_id=${delivery} AND t.target=${external}
      AND (t.last_event IS NULL OR t.last_event LIKE 'interaction:%')
      AND s.user_id=${owner} AND coalesce(s.chat_type,'c2c')=${target.chatType}
      AND im.platform=${target.platform} AND im.connection_id=${connection}
    ON CONFLICT DO NOTHING RETURNING session_id`.execute(db)
  if (!claim.rows.length) return 'unavailable'
  let state = 'unknown'
  try {
    await send(target.chatType === 'group' ? { target, text }
      : { target: { platform: target.platform, chatType: 'c2c' }, connectionId: connection, text })
    state = 'sent'
  } finally {
    await sql`UPDATE agent_session_notifications SET state=${state}
      WHERE session_id=${source} AND delivery_id=${delivery} AND event='im_reply'`.execute(db)
  }
  return 'sent'
}
