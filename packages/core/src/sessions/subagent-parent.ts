import { sql, type Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
import type { RunIdentity } from '@gugu/agent/models'
import { dataContext } from '@gugu/agent/shared/core-contracts'

export function parentWorkspace(db: Kysely<Database>, parent: RunIdentity) {
  const owner = dataContext(parent.ownerId).ownerId.replaceAll('-', '')
  return sql<{ session_context: string | null }>`SELECT session_context FROM agent_sessions
      WHERE user_id=${owner} AND id=${Number(parent.sessionId)} AND (source IS NULL OR source='web')`.execute(db)
}

export function imBinding(db: Kysely<Database>, parent: RunIdentity) {
  return sql<{ platform: string; connection_id: string; chat_type: string | null }>`
        SELECT im.platform,im.connection_id,s.chat_type FROM desktop_im_sessions im
        JOIN agent_sessions s ON s.id=im.session_id AND s.user_id=im.owner_id
        WHERE im.owner_id=${dataContext(parent.ownerId).ownerId.replaceAll('-', '')}
          AND session_id=${Number(parent.sessionId)}`.execute(db)
}

export function groupSession(db: Kysely<Database>, parent: RunIdentity) {
  return sql`SELECT 1 FROM agent_sessions WHERE id=${Number(parent.sessionId)}
        AND user_id=${dataContext(parent.ownerId).ownerId.replaceAll('-', '')} AND chat_type='group'`.execute(db)
}
