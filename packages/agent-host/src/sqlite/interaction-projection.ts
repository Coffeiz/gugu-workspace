import type { Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
import { createSqlAgentInteractionHistory } from '@gugu/agent-store/sessions/interaction-history'
import { createSqliteInteractionProjection as create } from '@gugu/agent-store/interaction/projection'

export function createSqliteInteractionProjection(db: Kysely<Database>, secretKey: string) {
  return create(db, createSqlAgentInteractionHistory(db, 'sqlite', undefined, secretKey))
}
