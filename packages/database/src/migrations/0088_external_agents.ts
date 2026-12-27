import type { LogicalMigration } from './plan.js'

// 本机登记簿不保存会话正文、审批内容或用户回答。
export const externalAgents = {
  id: '0088_external_agents',
  targets: ['sqlite'],
  tables: ['external_sessions', 'external_deliveries', 'external_interactions'],
  indexes: ['uq_external_native', 'uq_external_request'],
  build: (db) => [
    db.schema
      .createTable('external_sessions')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('owner', 'text', (c) => c.notNull())
      .addColumn('driver', 'text', (c) => c.notNull())
      .addColumn('instance', 'text', (c) => c.notNull())
      .addColumn('native', 'text', (c) => c.notNull())
      .addColumn('directory', 'text', (c) => c.notNull())
      .addColumn('workspace', 'text', (c) => c.notNull())
      .addColumn('identity', 'text', (c) => c.notNull())
      .addColumn('title', 'text', (c) => c.notNull())
      .addColumn('updated', 'text', (c) => c.notNull())
      .addColumn('model', 'text')
      .addColumn('latest', 'text'),
    db.schema
      .createIndex('uq_external_native')
      .unique()
      .on('external_sessions')
      .columns(['driver', 'instance', 'native']),
    db.schema
      .createTable('external_deliveries')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('session', 'text', (c) => c.notNull().references('external_sessions.id').onDelete('cascade'))
      .addColumn('client', 'text', (c) => c.notNull())
      .addColumn('digest', 'text', (c) => c.notNull())
      .addColumn('generation', 'text', (c) => c.notNull())
      .addColumn('source', 'text')
      .addColumn('run', 'text')
      .addColumn('seq', 'integer', (c) => c.notNull().defaultTo(0))
      .addColumn('state', 'text', (c) => c.notNull()),
    db.schema.createIndex('uq_external_request').unique().on('external_deliveries').columns(['session', 'client']),
    db.schema
      .createTable('external_interactions')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('delivery', 'text', (c) => c.notNull().references('external_deliveries.id').onDelete('cascade'))
      .addColumn('generation', 'text', (c) => c.notNull())
      .addColumn('expires', 'integer', (c) => c.notNull())
      .addColumn('consumed', 'integer', (c) => c.notNull().defaultTo(0)),
  ],
} as const satisfies LogicalMigration
