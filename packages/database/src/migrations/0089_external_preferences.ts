import type { LogicalMigration } from './plan.js'

export const externalPreferences = {
  id: '0089_external_preferences',
  targets: ['sqlite'],
  prerequisites: ['external_sessions'],
  tables: ['external_preferences', 'external_efforts', 'external_config_receipts'],
  build: (db) => [
    db.schema
      .createTable('external_preferences')
      .addColumn('number', 'integer', (c) => c.primaryKey().autoIncrement())
      .addColumn('session', 'text', (c) =>
        c.notNull().unique().references('external_sessions.id').onDelete('cascade'),
      )
      .addColumn('grants', 'text', (c) => c.notNull().defaultTo('[]'))
      .addColumn('intent', 'text')
      .addColumn('revision', 'integer', (c) => c.notNull().defaultTo(0)),
    db.schema
      .createTable('external_efforts')
      .addColumn('session', 'text', (c) => c.notNull().references('external_sessions.id').onDelete('cascade'))
      .addColumn('model', 'text', (c) => c.notNull())
      .addColumn('effort', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('external_effort_pk', ['session', 'model']),
    db.schema
      .createTable('external_config_receipts')
      .addColumn('session', 'text', (c) => c.notNull().references('external_sessions.id').onDelete('cascade'))
      .addColumn('request', 'text', (c) => c.notNull())
      .addColumn('receipt', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('external_config_pk', ['session', 'request']),
  ],
} as const satisfies LogicalMigration
