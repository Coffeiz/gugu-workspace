import type { LogicalMigration } from './plan.js'

// 外部唤醒最多消费一次来源投递，只保存运行引用和授权绑定。
export const externalWaits = {
  id: '0104_external_waits',
  targets: ['sqlite'],
  prerequisites: ['external_sessions'],
  tables: ['external_waits'],
  build: db => [db.schema.createTable('external_waits')
    .addColumn('session', 'text', c => c.notNull().references('external_sessions.id').onDelete('cascade'))
    .addColumn('delivery', 'text', c => c.notNull().primaryKey())
    .addColumn('id', 'text', c => c.notNull().unique())
    .addColumn('payload', 'text', c => c.notNull())
    .addColumn('deadline', 'bigint', c => c.notNull())
    .addColumn('consumed', 'integer', c => c.notNull().defaultTo(0)),
  db.schema.createIndex('external_waits_due').on('external_waits').columns(['consumed', 'deadline'])],
} as const satisfies LogicalMigration
