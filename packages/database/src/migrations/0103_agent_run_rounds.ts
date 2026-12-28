import type { LogicalMigration } from './plan.js'

// 目录查询只读轮次编号，避免读取加密检查点或正文。
export const agentRunRounds = {
  id: '0103_agent_run_rounds',
  targets: ['sqlite', 'postgres'],
  prerequisites: ['agent_sessions'],
  tables: ['agent_run_rounds'],
  build: (db) => [
    db.schema.createTable('agent_run_rounds')
      .addColumn('session_id', 'integer', c => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('run_id', 'text', c => c.notNull())
      .addColumn('round', 'integer', c => c.notNull())
      .addPrimaryKeyConstraint('agent_run_rounds_pk', ['session_id', 'run_id']),
  ],
} as const satisfies LogicalMigration
