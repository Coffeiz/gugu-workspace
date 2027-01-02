import { sql } from 'kysely'
import type { LogicalMigration } from './plan.js'

// 推理强度统一由用户按会话在 agent_session_model_preferences 选择，不再在凭据层持久化。
export const dropCredentialReasoningEffort = {
  id: '0102_drop_credential_reasoning_effort',
  targets: ['postgres'],
  prerequisites: ['user_provider_credentials'],
  build: db => [
    { compile: () => sql`ALTER TABLE user_provider_credentials DROP COLUMN IF EXISTS reasoning_effort`.compile(db) },
  ],
} as const satisfies LogicalMigration
