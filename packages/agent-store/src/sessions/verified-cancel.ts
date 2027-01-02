import type { Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
import { dataContext } from '@gugu/agent/shared/core-contracts'
import { readActivity } from './activity.js'
import { sessionQueries, type createSqlAgentSessionDirectoryReader } from './session-tools.js'
import { withdrawQueuedDelivery } from './cancellation.js'

type Db = Kysely<Database>
interface SessionControl {
  createSqliteAgentExecutionPhaseReader(db: Db): NonNullable<Parameters<typeof createSqlAgentSessionDirectoryReader>[2]>
  createSqliteAgentAdmission(db: Db): {
    requestCancel(owner: string, session: number, run: string): Promise<{ outcome: 'requested' | 'already_completed' }>
  }
}

// MCP 使用自己的确认入口。可信宿主提交确认时看到的版本，执行端在写事务中复核。
export async function cancelVerifiedDesktopSession(
  { createSqliteAgentAdmission, createSqliteAgentExecutionPhaseReader }: SessionControl,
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
