import type { LogicalMigration } from './plan.js'

export const externalApproval = {
  id: '0094_external_approval',
  targets: ['sqlite'],
  prerequisites: ['external_preferences'],
  refreshSqliteDefinitions: ['0089_external_preferences'],
  build: (db) => [
    db.schema.alterTable('external_preferences')
      .addColumn('approval', 'text', (c) => c.notNull().defaultTo('confirm')),
  ],
} as const satisfies LogicalMigration
