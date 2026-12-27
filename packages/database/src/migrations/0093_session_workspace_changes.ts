import type { LogicalMigration } from './plan.js'

// 自身切换等待原运行结束。工作区只存业务标识和名称，不存宿主路径。
export const sessionWorkspaceChanges = {
  id: '0093_session_workspace_changes',
  targets: ['sqlite', 'postgres'],
  prerequisites: ['agent_sessions'],
  tables: ['agent_session_workspace_changes'],
  build: db => [
    db.schema.createTable('agent_session_workspace_changes')
      .addColumn('session_id', 'integer', c => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('request_id', 'text', c => c.notNull())
      .addColumn('pending_run', 'text')
      .addColumn('result', 'text', c => c.notNull())
      .addPrimaryKeyConstraint('agent_workspace_change_pk', ['session_id', 'request_id']),
  ],
} as const satisfies LogicalMigration
