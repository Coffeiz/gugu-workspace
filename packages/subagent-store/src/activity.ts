import { sql, type Kysely } from 'kysely'

// 仅检查该次投递，不把同一会话上另一轮的阶段套到尚无检查点的消息上。
export async function deliveryPhase(db: Kysely<any>, backend: 'sqlite' | 'postgres', owner: string, session: number, run: string) {
  const { rows: [receipt] } = await sql<{ dispatch: string }>`
    SELECT ${backend === 'sqlite' ? sql`CASE WHEN r.dispatch='started' AND EXISTS (
      SELECT 1 FROM agent_run_controls c WHERE c.user_id=s.user_id AND c.session_id=r.target_session_id
        AND c.run_id=r.target_run_id AND c.startup_failed=1
    ) THEN 'failed' ELSE r.dispatch END` : sql`r.dispatch`} AS dispatch
    FROM agent_inbox_deliveries r JOIN agent_sessions s ON s.id=r.target_session_id
    WHERE s.user_id=${owner} AND r.target_session_id=${session} AND r.target_run_id=${run}
      AND r.dispatch IN ('queued','started','cancelled') LIMIT 1`.execute(db)
  if (!receipt) return null
  if (receipt.dispatch === 'cancelled' || receipt.dispatch === 'failed') return receipt.dispatch
  if (backend === 'sqlite') return receipt.dispatch === 'queued' ? 'queued' : receipt.dispatch === 'started' ? 'running' : null
  const { rows: [dispatch] } = await sql<{ state: string }>`SELECT state FROM agent_run_dispatch
    WHERE user_id=${owner} AND session_id=${session} AND run_id=${run}
      AND NOT cancel_requested AND request_expires_at>clock_timestamp()`.execute(db)
  return dispatch?.state === 'queued' ? 'queued' : dispatch?.state === 'selected' ? 'running' : null
}
