import type { LogicalMigration } from './plan.js'

// 只保存派发与事件标识，投递前按当前可信绑定重建收件人和安全摘要。
export const sessionNotifications = {
  id: '0098_session_notifications',
  targets: ['sqlite', 'postgres'],
  prerequisites: ['agent_session_tracking'],
  tables: ['agent_session_notifications'],
  build: db => [
    db.schema.createTable('agent_session_notifications')
      .addColumn('session_id','integer',c => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('delivery_id','text',c => c.notNull())
      .addColumn('event','text',c => c.notNull())
      .addColumn('state','text',c => c.notNull())
      .addColumn('due','bigint',c => c.notNull())
      .addPrimaryKeyConstraint('session_notification_pk',['session_id','delivery_id','event']),
    db.schema.createIndex('session_notification_due').on('agent_session_notifications').columns(['state','due']),
  ],
} as const satisfies LogicalMigration
