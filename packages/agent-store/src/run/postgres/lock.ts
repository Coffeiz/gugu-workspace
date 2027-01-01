import type { RunIdentity } from '@gugu/agent/models'
import type { PoolClient } from 'pg'

export function startupParameters(identity: RunIdentity): [string, number, string] {
  const session = Number(identity.sessionId)
  if (!identity.ownerId || !identity.runId || identity.runId.length > 128 || !/^[1-9]\d*$/.test(identity.sessionId) || !Number.isSafeInteger(session)) throw new TypeError('Agent run 身份无效')
  return [identity.ownerId, session, identity.runId]
}
/** 所有启动登记、租约获取、首次 checkpoint 必须先以相同顺序锁住会话。 */
export async function lockAgentRunSession(client: PoolClient, identity: RunIdentity): Promise<boolean> {
  const [owner, session] = startupParameters(identity)
  const result = await client.query('SELECT id FROM agent_sessions WHERE user_id = $1 AND id = $2 FOR UPDATE', [owner, session])
  return result.rowCount === 1
}

/** 未登记的历史运行继续允许执行；已判定失败的运行不能重新启动。 */
export async function agentRunStartupFailed(client: PoolClient, identity: RunIdentity): Promise<boolean> {
  const result = await client.query("SELECT 1 FROM agent_run_startups WHERE user_id = $1 AND session_id = $2 AND run_id = $3 AND status = 'failed'", startupParameters(identity))
  return result.rowCount === 1
}
