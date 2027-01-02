import type { Pool, PoolClient } from 'pg'
import type { RunIdentity } from '@gugu/agent/models'
import { withPostgresTransaction } from '@gugu/database/postgres/transaction'
import { withBorrowedAgentPostgres } from '@gugu/database/postgres/borrowed'
import { readBackgroundWakeCandidates, writeBackgroundWakeAnchor } from '../../subagent/ports.js'
import { registerAgentRunStartupLocked } from './start.js'
import { enqueueAgentRunLocked, type RunModelPin } from './dispatch.js'

export function assertCancelIdentity(identity: RunIdentity): void {
  if (!identity.ownerId || identity.ownerId.length > 128 || /[\r\n]/.test(identity.ownerId)
    || !/^[1-9]\d*$/.test(identity.sessionId) || !Number.isSafeInteger(Number(identity.sessionId))
    || !identity.runId || identity.runId.length > 128 || /[\r\n]/.test(identity.runId))
    throw new TypeError('Agent run cancellation identity invalid')
}

/** 子执行复用父 Run 的持久取消状态。 */
export async function isWebSubagentParentCancelled(pool: Pick<Pool, 'query'>, parent: RunIdentity): Promise<boolean> {
  assertCancelIdentity(parent)
  const { rows } = await pool.query(`SELECT 1 FROM agent_run_dispatch
    WHERE user_id=$1 AND session_id=$2 AND run_id=$3 AND cancel_requested=true`,
  [parent.ownerId, parent.sessionId, parent.runId])
  return rows.length > 0
}

export async function isPostgresChild(pool: Pick<Pool, 'query'>, owner: string, session: string) {
  const result = await pool.query("SELECT 1 FROM agent_sessions WHERE user_id=$1 AND id=$2 AND source='subagent'", [owner, session])
  return result.rowCount === 1
}

export async function hasPostgresRunSchema(pool: Pick<Pool, 'query'>) {
  const { rows: [schema] } = await pool.query("SELECT to_regclass('agent_run_checkpoints') IS NOT NULL AS ready")
  return schema?.ready === true
}

/** 唤醒只消费尚未处理、确属当前 owner 的后台结果，空闲复核、锚点和调度同事务。 */
export async function enqueuePostgresWake(pool: Pick<Pool, 'connect'>, identity: RunIdentity, secretKey: string,
  accessVersion: string, pin: RunModelPin | undefined, dispatchTtlSeconds: number) {
  await withPostgresTransaction(pool, async client => {
    const session = await client.query<{ last_message_seq: string }>(`SELECT last_message_seq FROM agent_sessions
      WHERE user_id=$1 AND id=$2 AND source='web' AND execution_state='idle' AND active_run_id IS NULL
      FOR UPDATE`, [identity.ownerId, identity.sessionId])
    if (!session.rows[0]) return
    const pending = await client.query(`SELECT 1 FROM agent_run_dispatch
      WHERE user_id=$1 AND session_id=$2 AND state IN ('queued','selected') LIMIT 1`, [identity.ownerId, identity.sessionId])
    if (pending.rowCount) return
    const sequence = Number(session.rows[0].last_message_seq) + 1
    const anchor = await withBorrowedAgentPostgres(client, async tx => {
      const [candidate] = await readBackgroundWakeCandidates(tx, identity.ownerId, identity.sessionId, 'postgres')
      if (!candidate) return null
      return writeBackgroundWakeAnchor(tx, identity, sequence, new Date().toISOString(), 'postgres', candidate.runId)
    })
    if (anchor === null) return
    await client.query('UPDATE agent_sessions SET last_message_seq=$3 WHERE user_id=$1 AND id=$2',
      [identity.ownerId, identity.sessionId, sequence])
    if (!await registerAgentRunStartupLocked(client, identity)) throw new Error('后台唤醒启动登记失败')
    await enqueueAgentRunLocked(client, secretKey, identity, {
      v: 2, source: 'web', userMessageId: anchor, locale: null, origin: null, accessVersion,
      ...(pin ? { model: { modelIdentity: pin.modelIdentity, accessScopeHash: pin.accessScopeHash } } : {}),
    }, dispatchTtlSeconds)
  })
}

/** 调用者在原会话锁内完成身份验证。只恢复指定序号的取消请求，不抢占后续轮次。 */
export async function cancelDispatchAtSequence(client: PoolClient, identity: RunIdentity, sequence: string | number) {
  assertCancelIdentity(identity)
  const result = await client.query(`UPDATE agent_run_dispatch d SET cancel_requested=true,
    state=CASE WHEN d.state='done' THEN CASE WHEN EXISTS(
      SELECT 1 FROM agent_run_dispatch other WHERE other.user_id=d.user_id AND other.session_id=d.session_id AND other.state='selected'
    ) THEN 'queued' ELSE 'selected' END ELSE d.state END,
    token=CASE WHEN d.state='done' THEN NULL ELSE d.token END,
    lease_expires_at=CASE WHEN d.state='done' THEN NULL ELSE d.lease_expires_at END
    WHERE d.user_id=$1 AND d.session_id=$2 AND d.run_id=$3 AND d.sequence=$4`,
    [identity.ownerId, identity.sessionId, identity.runId, sequence])
  return result.rowCount === 1
}

/** 重建期间只接受在租约内的当前执行者发出的取消。 */
export async function cancelLeasedDispatch(pool: Pick<Pool, 'query'>, identity: RunIdentity, token: string, fence: number) {
  assertCancelIdentity(identity)
  const result = await pool.query(`UPDATE agent_run_dispatch SET cancel_requested=true
    WHERE user_id=$1 AND session_id=$2 AND run_id=$3 AND state='selected' AND token=$4 AND fence=$5
    AND lease_expires_at>clock_timestamp() RETURNING run_id`, [identity.ownerId, identity.sessionId, identity.runId, token, fence])
  return result.rowCount === 1
}
