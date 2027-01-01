import { sql, type Transaction } from 'kysely'
import { CoreError, dataContext } from '@gugu/agent/shared/core-contracts'
import type { Database } from '@gugu/database/schema'
import type { RunIdentity } from '@gugu/agent/models'

export function sessionScope(ownerId: string, session: number) {
  const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
  if (!Number.isSafeInteger(session) || session < 1) throw new CoreError('invalid_request', '会话 ID 无效')
  return { owner, session }
}

/** 调用方已在同一事务验证会话归属并写入本次输入消息。 */
export async function registerSqliteAgentRun(tx: Transaction<Database>, identity: RunIdentity,
  userMessageId: number, sequence: number, timestamp: string) {
  const { owner, session } = sessionScope(identity.ownerId, Number(identity.sessionId))
  await sql`INSERT INTO agent_run_admissions(user_id,session_id,run_id,user_message_id)
    VALUES(${owner},${session},${identity.runId},${userMessageId})`.execute(tx)
  await sql`UPDATE agent_sessions SET active_run_id=${identity.runId},execution_state='running',
    last_message_seq=max(last_message_seq,${sequence}),updated_at=${timestamp} WHERE id=${session} AND user_id=${owner}`.execute(tx)
}
