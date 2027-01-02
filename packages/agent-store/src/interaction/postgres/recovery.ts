import { withBorrowedAgentPostgres } from '@gugu/database/postgres/borrowed'
import { pruneSettledPrompts } from '../../sessions/lifecycle.js'
import type { Pool, PoolClient } from 'pg'
import type { RunIdentity } from '@gugu/agent/models'

/** 与收据、会话和调度行的加锁读取共用事务。两处租约的有效期保持一致。 */
export async function claimResumeLocked(client: PoolClient, identity: RunIdentity,
  receipt: { promptId: number; receipt: string }, claimToken: string) {
  const claimed = await client.query(`UPDATE agent_interaction_resumes SET claim_token=$6,claim_expires_at=clock_timestamp()+interval '30 seconds'
    WHERE user_id=$1 AND session_id=$2 AND run_id=$3 AND prompt_id=$4 AND receipt=$5 RETURNING prompt_id`,
  [identity.ownerId, identity.sessionId, identity.runId, receipt.promptId, receipt.receipt, claimToken])
  if (claimed.rowCount !== 1) throw new Error('IM 交互恢复认领失败')
}

export async function selectResumeDispatchLocked(client: PoolClient, identity: RunIdentity, token: string) {
  const updated = await client.query<{ fence: string | number }>(`UPDATE agent_run_dispatch SET state='selected',token=$4,fence=fence+1,
    lease_expires_at=clock_timestamp()+interval '30 seconds',blocked_reason=NULL
    WHERE user_id=$1 AND session_id=$2 AND run_id=$3 RETURNING fence`, [identity.ownerId, identity.sessionId, identity.runId, token])
  const fence = Number(updated.rows[0]?.fence)
  if (!Number.isSafeInteger(fence) || fence < 1) throw new Error('IM 交互调度认领失败')
  return fence
}

export async function settleTerminalResume(pool: Pick<Pool, 'query'>, identity: RunIdentity, promptId: number, receipt: string) {
  await pool.query(`UPDATE agent_interaction_resumes r SET completed_at=COALESCE(completed_at,clock_timestamp()),claim_token=NULL,claim_expires_at=NULL
    WHERE user_id=$1 AND session_id=$2 AND run_id=$3 AND prompt_id=$4 AND receipt=$5
      AND EXISTS(SELECT 1 FROM agent_run_checkpoints c WHERE c.user_id=r.user_id AND c.session_id=r.session_id AND c.run_id=r.run_id AND c.status IN ('completed','cancelled','failed','unknown'))`,
  [identity.ownerId, identity.sessionId, identity.runId, promptId, receipt])
}

/** 保留仍在等待的请求，只回收早于最旧正文的已结算记录。 */
export async function pruneSettledPromptsLocked(client: PoolClient, ownerId: string, sessionId: number) {
  return withBorrowedAgentPostgres(client, db => pruneSettledPrompts(db, ownerId, sessionId))
}
