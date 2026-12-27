import type { LogicalMigration } from './plan.js'

// 会话授权不能扩大为整个客户端的授权。升级后由用户重新开启。
export const externalMcp = {
  id: '0092_external_mcp',
  targets: ['sqlite'],
  prerequisites: ['external_preferences'],
  refreshSqliteDefinitions: ['0089_external_preferences'],
  tables: ['external_mcp'],
  build: (db) => [
    db.schema.createTable('external_mcp')
      .addColumn('owner', 'text', (c) => c.notNull())
      .addColumn('driver', 'text', (c) => c.notNull())
      .addColumn('generation', 'text', (c) => c.notNull())
      .addPrimaryKeyConstraint('external_mcp_pk', ['owner', 'driver']),
    db.schema.alterTable('external_preferences').dropColumn('grants'),
  ],
} as const satisfies LogicalMigration
