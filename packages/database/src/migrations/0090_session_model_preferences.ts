import type { LogicalMigration } from './plan.js'

export const sessionModelPreferences = {
  id: '0090_session_model_preferences',
  refreshSqliteDefinitions: ['0080_agent_sessions'],
  targets: ['sqlite', 'postgres'],
  prerequisites: ['agent_sessions'],
  tables: ['agent_session_model_preferences', 'agent_session_model_receipts'],
  build: (db) => [
    db.schema
      .alterTable('agent_sessions')
      .addColumn('model_config_version', 'integer', (c) => c.notNull().defaultTo(0)),
    db.schema
      .createTable('agent_session_model_preferences')
      .addColumn('session_id', 'integer', (c) => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('model_id', 'text', (c) => c.notNull())
      .addColumn('reasoning_effort', 'text', (c) => c.notNull())
      .addColumn('updated_at', 'bigint', (c) => c.notNull())
      .addPrimaryKeyConstraint('agent_session_pref_pk', ['session_id', 'model_id']),
    db.schema
      .createTable('agent_session_model_receipts')
      .addColumn('session_id', 'integer', (c) => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('request_id', 'text', (c) => c.notNull())
      .addColumn('result', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('agent_session_receipt_pk', ['session_id', 'request_id']),
  ],
} as const satisfies LogicalMigration
