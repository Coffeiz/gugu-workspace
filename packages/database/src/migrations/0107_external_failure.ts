import type { LogicalMigration } from './plan.js'

// 只保存标准错误分类与已知业务码。旧投递没有结构化原因。
export const externalFailure = {
  id: '0107_external_failure',
  targets: ['sqlite'],
  prerequisites: ['external_deliveries'],
  refreshSqliteDefinitions: ['0088_external_agents'],
  build: (db) => [db.schema.alterTable('external_deliveries').addColumn('failure_code', 'text')],
} as const satisfies LogicalMigration
