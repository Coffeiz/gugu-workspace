import { sql, type Kysely } from 'kysely'
export { ensureLlmPresets, llmPresetKeys, LlmStrategyConfigurationError, type LlmStrategyMutator } from '@gugu/agent/config/llm-strategy'

/** 全局配置变化只清 active continuation；不解密、不删除会话或 canonical history。 */
export async function invalidateAllProviderReasoningStates<DB>(db: Kysely<DB>): Promise<number> {
  const result = await sql<{ id: number }>`UPDATE provider_reasoning_states SET status='invalidated',invalidated_reason='config_changed',invalidated_at=CURRENT_TIMESTAMP,encrypted_payload='',payload_nonce='',encrypted_data_key='',payload_size=0,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE status='active' RETURNING id`.execute(db)
  return result.rows.length
}
