import type { LogicalMigration } from './plan.js'

// 记录每轮外部投递的起止时间，使无原生时间戳的 ACP 回放（如 WorkBuddy）在重启后仍能展示时间戳与整轮耗时。
export const externalDeliveryTimes = {
  id: '0105_external_delivery_times',
  targets: ['sqlite'],
  prerequisites: ['external_deliveries'],
  refreshSqliteDefinitions: ['0088_external_agents'],
  build: (db) => [
    db.schema.alterTable('external_deliveries').addColumn('started_at', 'text'),
    db.schema.alterTable('external_deliveries').addColumn('completed_at', 'text'),
  ],
} as const satisfies LogicalMigration
