import type { LogicalMigration } from './plan.js'

// 只保存不可逆摘要、权限差异和投递状态，原始交互仍由目标会话持有。
export const sessionDecisions = {
  id: '0097_session_decisions',
  targets: ['sqlite', 'postgres'],
  prerequisites: ['agent_sessions'],
  tables: ['agent_session_approvals', 'agent_session_decisions', 'agent_session_tracking'],
  build: db => [
    db.schema.createTable('agent_session_approvals')
      .addColumn('session_id', 'integer', c => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('run_id', 'text', c => c.notNull())
      .addColumn('revision', 'text', c => c.notNull())
      .addColumn('binding', 'text', c => c.notNull())
      .addColumn('mode', 'text', c => c.notNull())
      .addPrimaryKeyConstraint('session_approval_pk', ['session_id', 'run_id']),
    db.schema.createTable('agent_session_decisions')
      .addColumn('session_id', 'integer', c => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('request_id', 'text', c => c.notNull())
      .addColumn('intent', 'text', c => c.notNull())
      .addColumn('result', 'text', c => c.notNull())
      .addPrimaryKeyConstraint('session_decision_pk', ['session_id', 'request_id']),
    db.schema.createTable('agent_session_tracking')
      .addColumn('session_id', 'integer', c => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('delivery_id', 'text', c => c.notNull())
      .addColumn('target', 'bigint', c => c.notNull())
      .addColumn('events', 'text', c => c.notNull())
      .addColumn('last_event', 'text')
      .addPrimaryKeyConstraint('session_tracking_pk', ['session_id', 'delivery_id']),
  ],
} as const satisfies LogicalMigration
