import { sql, type Kysely } from 'kysely'

/** 只参与业务方持有的事务。调用前会话域已检查 owner、活动状态和历史水位。 */
export async function resetRunState<DB>(tx: Kysely<DB>, owner: string, sessionId: number) {
  await sql`DELETE FROM interaction_prompts WHERE user_id=${owner} AND session_id=${sessionId}`.execute(tx)
  await sql`DELETE FROM agent_run_checkpoints WHERE user_id=${owner} AND session_id=${sessionId}`.execute(tx)
}

export async function pruneSettledPrompts<DB>(tx: Kysely<DB>, owner: string, sessionId: number) {
  const result = await sql`DELETE FROM interaction_prompts
    WHERE session_id=${sessionId} AND user_id=${owner} AND status IN ('resolved','expired','cancelled')
      AND created_at < (SELECT min(created_at) FROM agent_messages WHERE session_id=${sessionId} AND role<>'summary')`.execute(tx)
  return Number(result.numAffectedRows ?? 0n)
}
