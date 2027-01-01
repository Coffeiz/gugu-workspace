import { sql, type Kysely } from 'kysely'

/** 跨会话协作只使用当前绑定。工具投递是内部事件，不能伪造 IM 主人来信。 */
export async function boundPostgresSession(db: Kysely<any>, owner: string, id: number,
  origin?: { platform: string; botId: string; platformUserId: string; chatType: 'c2c' | 'group'; chatId: string | null }) {
  // 以 IM 身份发起协作时，另核对密封调度记录里的原始发言人和路由。
  const sender = origin ? sql`AND b.platform=${origin.platform} AND s.bot_id=${origin.botId}
    AND b.owner_platform_user_id=${origin.platformUserId} AND s.chat_type=${origin.chatType}
    ${origin.chatType === 'group' ? sql`AND s.chat_id=${origin.chatId}` : sql``}` : sql``
  const { rows } = await sql`SELECT 1 FROM agent_sessions s JOIN user_bots b
    ON b.user_id=s.user_id AND b.id::text=s.bot_id AND b.platform=s.source
    WHERE s.user_id=${owner} AND s.id=${id} ${sender} AND b.enabled AND b.owner_platform_user_id IS NOT NULL
      AND b.owner_platform_user_id<>'' AND (
        (s.chat_type='c2c' AND s.platform_user_id=b.owner_platform_user_id)
        OR (s.chat_type='group' AND s.chat_id IS NOT NULL AND s.chat_id<>'' AND
          CASE WHEN b.platform='feishu' THEN b.feishu_group_chat_enabled IS DISTINCT FROM FALSE
            ELSE b.group_chat_enabled IS TRUE END))`.execute(db)
  return rows.length === 1
}
