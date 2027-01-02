import type { PoolClient } from 'pg'
import { withBorrowedAgentPostgres } from '@gugu/database/postgres/borrowed'
import { enqueueAgentRagRebuildInTransaction, enqueueSessionIndex } from './rebuild-worker.js'

/** 沿用业务事务和行锁，全量重建优先于增量任务。 */
export function enqueuePostgresAgentRagRebuild(
  client: PoolClient,
  ownerId: string,
  source: 'conversation' | 'project' | 'calendar',
  target?: { sessionId: number; previousBaseline: number },
): Promise<void> {
  return withBorrowedAgentPostgres(client, tx => source === 'conversation' && target
    ? enqueueSessionIndex(tx, 'postgres', ownerId, target.sessionId, target.previousBaseline)
    : enqueueAgentRagRebuildInTransaction(tx, 'postgres', ownerId, source))
}
