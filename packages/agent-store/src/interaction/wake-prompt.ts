import { createHash } from 'node:crypto'
import type { Kysely } from 'kysely'
import { sql } from 'kysely'
import type { Database } from '@gugu/database/schema'
import type { RunIdentity } from '@gugu/agent/models'
import { deriveInteractionActionToken } from '@gugu/agent/interactions/action-token'
import { dataContext } from '@gugu/agent/shared/core-contracts'

/** 只为仍有效的操作签发令牌。发送在事务结束后由平台完成。 */
export function issueWakePrompt(db: Kysely<Database>, identity: RunIdentity, secret: string, enabled: boolean) {
  const { ownerId } = identity
  const sessionId = Number(identity.sessionId)
  return db.transaction().execute(async tx => {
    const ownerKey = dataContext(ownerId).ownerId.replaceAll('-', '')
    const { rows: [prompt] } = await sql<{ id: number; kind: string; title: string | null; body: string | null }>`
      SELECT p.id,p.kind,p.title,p.body FROM agent_interaction_bindings b
      JOIN interaction_prompts p ON p.id=b.prompt_id AND p.user_id=b.user_id AND p.session_id=b.session_id
      WHERE b.user_id=${ownerKey} AND b.session_id=${sessionId} AND b.run_id=${identity.runId}
        AND p.status='active' ORDER BY p.id DESC LIMIT 1`.execute(tx)
    if (!prompt || prompt.kind !== 'confirm' || !enabled) return { prompt, options: [] }
    const { rows: actions } = await sql<{ id: number; option_id: string }>`
      SELECT id,option_id FROM interaction_actions
      WHERE prompt_id=${prompt.id} AND status='pending' AND option_id IN ('confirm','cancel')
        AND action_type=option_id ORDER BY id`.execute(tx)
    const options: { id: string; label: string; token: string }[] = []
    for (const action of actions) {
      const token = deriveInteractionActionToken(ownerId, prompt.id, action.id, secret)
      const hash = createHash('sha256').update(token).digest('hex')
      const updated = await sql`UPDATE interaction_actions SET token_hash=${hash}
        WHERE id=${action.id} AND prompt_id=${prompt.id} AND status='pending'
          AND julianday(expires_at)>julianday('now') RETURNING id`.execute(tx)
      if (updated.rows.length)
        options.push({ id: action.option_id, label: action.option_id === 'confirm' ? '允许一次' : '取消', token })
    }
    return { prompt, options }
  })
}
