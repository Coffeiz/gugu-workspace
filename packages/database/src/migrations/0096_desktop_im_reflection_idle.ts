import type { LogicalMigration } from './plan.js'

const table = 'desktop_im_reflection_triggers'
const column = 'idle_due_at_ms'

// 部分旧库缺少空闲截止时间，当前基线已包含该列。保留已有截止时间和触发计数。
export const desktopImReflectionIdle = {
  id: '0096_desktop_im_reflection_idle',
  targets: ['sqlite'],
  prerequisites: [table],
  tables: [table],
  sqliteNullableIntegerColumn: { table, column },
  build: db => [db.schema.alterTable(table).addColumn(column, 'integer')],
} as const satisfies LogicalMigration
