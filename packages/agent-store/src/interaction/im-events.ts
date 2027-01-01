import { sql, type Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'

type Db = Kysely<Database>

/** 宿主先验证事件、连接与委派绑定。已委派的提示可能属于子会话，按其原始提示键更新。 */
export async function cancelImConfirmation(tx: Db, owner: string, sessionId: number, promptId: number, at: string) {
  await sql`UPDATE interaction_prompts SET status='cancelled',resolved_at=${at}
    WHERE user_id=${owner} AND session_id=${sessionId} AND id=${promptId} AND status='active'`.execute(tx)
}

export async function issueImSecret(tx: Db, owner: string, promptId: number, tokenHash: string) {
  if (!tx.isTransaction) return false
  const result = await sql`UPDATE interaction_prompts SET schema_json=json_set(schema_json,'$.desktop_secret_button_hash',${tokenHash})
    WHERE id=${promptId} AND user_id=${owner} AND status='active' AND julianday(expires_at)>julianday('now')
    RETURNING id`.execute(tx)
  return result.rows.length === 1
}

export async function startImSecret(db: Db, owner: string, promptId: number, event: string, tokenHash: string | null) {
  const result = await sql`UPDATE interaction_prompts SET schema_json=json_set(schema_json,'$.desktop_secret_start_event',${event})
    WHERE id=${promptId} AND user_id=${owner} AND status='active'
      AND julianday(expires_at)>julianday('now')
      AND json_type(schema_json,'$.desktop_secret_start_event') IS NULL
      ${tokenHash ? sql`AND json_extract(schema_json,'$.desktop_secret_button_hash')=${tokenHash}` : sql``}
    RETURNING id`.execute(db)
  return result.rows.length === 1
}
