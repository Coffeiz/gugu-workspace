import type { LogicalMigration } from './plan.js'

// 仅保存可公开的工具状态。原始事件和参数仍使用运行时的加密存储。
export const agentActivity = {
  id: '0100_agent_activity',
  targets: ['sqlite', 'postgres'],
  prerequisites: ['agent_sessions'],
  tables: ['agent_activity'],
  build: (db) => [
    db.schema
      .createTable('agent_activity')
      .addColumn('session_id', 'integer', (c) => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('run_id', 'text', (c) => c.notNull())
      .addColumn('tool_id', 'text', (c) => c.notNull())
      .addColumn('name', 'text', (c) => c.notNull())
      .addColumn('state', 'text', (c) => c.notNull())
      .addColumn('started', 'bigint', (c) => c.notNull())
      .addColumn('updated', 'bigint', (c) => c.notNull())
      .addColumn('seq', 'bigint', (c) => c.notNull())
      .addPrimaryKeyConstraint('agent_activity_pk', ['session_id', 'run_id', 'tool_id']),
    db.schema.createIndex('agent_activity_recent').on('agent_activity').columns(['session_id', 'run_id', 'seq']),
  ],
} as const satisfies LogicalMigration
