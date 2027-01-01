import { sql, type Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
import type { RunIdentity } from '@gugu/agent/models'
import { dataContext } from '@gugu/agent/shared/core-contracts'

export function admittedParent(db: Kysely<Database>, identity: RunIdentity) {
  const owner = dataContext(identity.ownerId).ownerId.replaceAll('-', '')
  return sql<{ chat_type: string | null }>`SELECT s.chat_type FROM agent_run_admissions a
          JOIN agent_sessions s ON s.id=a.session_id AND s.user_id=a.user_id
          WHERE a.user_id=${owner} AND a.session_id=${Number(identity.sessionId)}
            AND a.run_id=${identity.runId} AND (s.source IS NULL OR s.source='web')`.execute(db)
}

export function savedModel(db: Kysely<Database>, identity: RunIdentity) {
  const owner = dataContext(identity.ownerId).ownerId.replaceAll('-', '')
  return sql<{ model_id: string }>`SELECT model_id FROM desktop_agent_run_models
          WHERE user_id=${owner} AND session_id=${Number(identity.sessionId)} AND run_id=${identity.runId}`.execute(db)
}

export function authorizedShell(db: Kysely<Database>, ownerId: string, identity: RunIdentity, parent: RunIdentity) {
  const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
  return sql`SELECT 1 FROM agent_run_leases l
        JOIN agent_subagent_executions e ON e.child_run_id=l.run_id AND e.child_session_id=l.session_id
        JOIN agent_subagent_deliveries d ON d.child_run_id=e.child_run_id
          AND d.owner_id=${ownerId} AND d.parent_session_id=${parent.sessionId} AND d.parent_run_id=${parent.runId}
          AND d.status IN ('queued','running')
        JOIN agent_run_checkpoints p ON p.user_id=l.user_id
        AND p.session_id=${parent.sessionId} AND p.run_id=${parent.runId}
        WHERE l.user_id=${owner} AND l.session_id=${identity.sessionId} AND l.run_id=${identity.runId}
          AND l.expires_at_ms>${Date.now()} AND p.status IN ('running','waiting','completed')
          AND NOT EXISTS (SELECT 1 FROM agent_run_controls c WHERE c.user_id=l.user_id AND c.cancel_requested=1
            AND ((c.session_id=p.session_id AND c.run_id=p.run_id) OR (c.session_id=l.session_id AND c.run_id=l.run_id)))`.execute(db)
}

export function deliveryParent(db: Kysely<Database>, identity: RunIdentity, sessionId: number) {
  return sql<{ parent_session_id: string; parent_run_id: string }>`
      SELECT d.parent_session_id,d.parent_run_id FROM agent_subagent_deliveries d
      JOIN agent_subagent_executions e USING(child_run_id)
      WHERE d.owner_id=${identity.ownerId} AND e.child_session_id=${sessionId} AND e.child_run_id=${identity.runId}
        AND d.status IN ('queued','running')`.execute(db)
}

export function wakeAdmission(db: Kysely<Database>, ownerId: string, parent: RunIdentity, sessionId: number) {
  return sql<{ run_id: string }>`SELECT a.run_id FROM agent_run_admissions a
      WHERE a.user_id=${dataContext(ownerId).ownerId.replaceAll('-', '')} AND a.session_id=${sessionId} AND a.run_id=${parent.runId}`.execute(db)
}

export function wakeControl(db: Kysely<Database>, ownerId: string, parent: RunIdentity, sessionId: number) {
  return sql<{ cancel_requested: number }>`SELECT cancel_requested FROM agent_run_controls
      WHERE user_id=${dataContext(ownerId).ownerId.replaceAll('-', '')} AND session_id=${sessionId} AND run_id=${parent.runId}`.execute(db)
}
