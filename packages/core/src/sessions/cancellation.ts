import { sql, type Kysely } from 'kysely'
import type { Database } from '../data/schema.js'
import { dataContext } from '../contracts/index.js'
import { createSqliteAgentAdmission } from '../runtime/run-sqlite-admission.js'
import { readActivity } from './activity.js'
import { createSqliteAgentExecutionPhaseReader } from './desktop.js'
import { sessionQueries } from './session-tools.js'

type Db = Kysely<Database>

// 调用方在事务内确认目标与版本。领取与撤回竞争时，只有仍在队列里的投递可撤回。
export async function withdrawQueuedDelivery(tx: Db, backend: 'postgres' | 'sqlite', owner: string, id: number, runId: string) {
  if (backend === 'postgres') {
    const locked = await sql`SELECT id FROM agent_sessions WHERE id=${id} AND user_id=${owner} FOR UPDATE`.execute(tx)
    if (!locked.rows.length) return false
    const removed = await sql`UPDATE agent_run_dispatch SET state='done',cancel_requested=true
      WHERE user_id=${owner} AND session_id=${id} AND run_id=${runId}
        AND state='queued' AND NOT cancel_requested AND request_expires_at>clock_timestamp()
      RETURNING run_id`.execute(tx)
    if (!removed.rows.length) return false
    await sql`UPDATE agent_sessions SET pending_message_count=(SELECT count(*) FROM agent_run_dispatch
      WHERE user_id=${owner} AND session_id=${id} AND state='queued') WHERE id=${id} AND user_id=${owner}`.execute(tx)
  }
  const receipt = await sql`UPDATE agent_session_send_receipts SET dispatch='cancelled'
    WHERE target_session_id=${id} AND target_run_id=${runId} AND dispatch='queued'
      AND EXISTS(SELECT 1 FROM agent_sessions WHERE user_id=${owner} AND id=${id}) RETURNING message_id`.execute(tx)
  if (!receipt.rows.length && backend === 'postgres') throw new Error('排队收据不一致')
  return receipt.rows.length > 0
}

// MCP 使用自己的确认入口。可信宿主提交确认时看到的版本，执行端在写事务中复核。
export async function cancelVerifiedDesktopSession(
  db: Db, ownerId: string, id: number, runId: string, revision: string, signal: AbortSignal,
) {
  const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
  return db.transaction().execute(async tx => {
    const port = sessionQueries(tx, 'sqlite', createSqliteAgentExecutionPhaseReader(tx), true)
    const entry = await port.lookup?.(ownerId, id, signal)
    if (!entry) return 'stale_target' as const
    const snapshot = await readActivity(tx, 'sqlite', owner, id, entry.execution_phase, runId)
    signal.throwIfAborted()
    if (snapshot.run_id !== runId) return 'stale_target' as const
    if (['failed', 'completed', 'cancelled'].includes(snapshot.status)) return 'already_completed' as const
    if (snapshot.stale || snapshot.revision !== revision) return 'stale_target' as const
    if (snapshot.status === 'queued')
      return await withdrawQueuedDelivery(tx, 'sqlite', owner, id, runId) ? 'removed' as const : 'stale_target' as const
    const result = await createSqliteAgentAdmission(tx).requestCancel(ownerId, id, runId)
    return result.outcome
  })
}
