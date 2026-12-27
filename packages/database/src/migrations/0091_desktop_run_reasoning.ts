import type { LogicalMigration } from './plan.js'

// 只保存档位，不复制凭据。等待确认、后台唤醒时继续使用原轮设置。
export const desktopRunReasoning = {
  id: '0091_desktop_run_reasoning',
  targets: ['sqlite'],
  prerequisites: ['desktop_agent_run_models'],
  tables: ['desktop_run_reasoning'],
  build: (db) => [
    db.schema
      .createTable('desktop_run_reasoning')
      .addColumn('user_id', 'text', (c) => c.notNull())
      .addColumn('session_id', 'integer', (c) => c.notNull())
      .addColumn('run_id', 'text', (c) => c.notNull())
      .addColumn('thinking', 'text')
      .addColumn('effort', 'text')
      .addPrimaryKeyConstraint('desktop_run_reasoning_pk', ['user_id', 'session_id', 'run_id'])
      .addForeignKeyConstraint(
        'desktop_run_reasoning_fk',
        ['user_id', 'session_id', 'run_id'],
        'desktop_agent_run_models',
        ['user_id', 'session_id', 'run_id'],
        (c) => c.onDelete('cascade'),
      ),
  ],
} as const satisfies LogicalMigration
