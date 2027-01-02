import type { LogicalMigration } from './plan.js'

export const externalQueue = {
  id: '0099_external_queue',
  targets: ['sqlite'],
  prerequisites: ['external_sessions'],
  tables: ['external_queue'],
  indexes: ['uq_external_queue_client'],
  build: db => [
    db.schema.createTable('external_queue')
      .addColumn('id', 'integer', c => c.primaryKey().autoIncrement())
      .addColumn('session', 'text', c => c.notNull().references('external_sessions.id').onDelete('cascade'))
      .addColumn('client', 'text', c => c.notNull())
      .addColumn('position', 'integer', c => c.notNull())
      .addColumn('version', 'integer', c => c.notNull().defaultTo(1))
      .addColumn('paused', 'integer', c => c.notNull().defaultTo(0))
      .addColumn('context', 'text', c => c.notNull())
      .addColumn('body', 'text', c => c.notNull())
      .addColumn('media', 'text', c => c.notNull()),
    db.schema.createIndex('uq_external_queue_client').unique().on('external_queue').columns(['session', 'client']),
  ],
} as const satisfies LogicalMigration
