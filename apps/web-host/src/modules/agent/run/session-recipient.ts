import type { Pool } from 'pg'

export async function sessionRecipient(pool: Pick<Pool, 'query'>, source: number, ownerId: string, delivery: string | null, sourceRun: string | null) {
  // 只回到派发时的主人和机器人。不能用该账号最近一次 IM 联系人替代。
  const { rows:[binding] } = await pool.query(`SELECT r.platform,r.bot_id,m.platform_user_id
    FROM gugu_im_inbound_receipts r
    JOIN agent_messages m ON m.id=r.message_id AND m.session_id=r.session_id AND m.run_id=r.run_id
    JOIN user_bots bot ON bot.id::text=r.bot_id AND bot.user_id=r.user_id AND bot.platform=r.platform AND bot.enabled
    JOIN users u ON u.id=bot.user_id AND u.is_active AND coalesce(u.account_status,'active')='active'
    WHERE r.session_id=$1 AND (r.run_id=$4 OR ($4 IS NULL AND EXISTS(
        SELECT 1 FROM agent_session_send_receipts sent WHERE sent.session_id=r.session_id AND sent.run_id=r.run_id
          AND sent.target_run_id=$2 AND sent.dispatch<>'replayed'))) AND r.user_id=$3 AND r.state='dispatched'
      AND m.role='user' AND r.chat_type=m.chat_type
      AND m.platform_user_id=bot.owner_platform_user_id`,[source,delivery,ownerId,sourceRun])
  return binding
}
