import type { LogicalMigration } from './plan.js'

// 同一组上限八个目标。只保留执行引用，不复制对话、工具参数和模型配置。
export const agentPeerWaits = {
  id: '0101_agent_peer_waits',
  targets: ['sqlite', 'postgres'],
  prerequisites: ['agent_sessions'],
  tables: ['agent_peer_waits'],
  build: (db) => [
    db.schema
      .createTable('agent_peer_waits')
      .addColumn('owner_id', 'text', (c) => c.notNull())
      .addColumn('source_id', 'integer', (c) => c.notNull().references('agent_sessions.id').onDelete('cascade'))
      .addColumn('source_run', 'text', (c) => c.notNull())
      .addColumn('call_id', 'text', (c) => c.notNull())
      .addColumn('wait_id', 'text', (c) => c.notNull().unique())
      .addColumn('refs', 'text', (c) => c.notNull())
      .addColumn('deadline_ms', 'bigint', (c) => c.notNull())
      .addColumn('check_ms', 'bigint', (c) => c.notNull())
      .addColumn('resolution', 'text')
      .addPrimaryKeyConstraint('agent_peer_waits_pk', ['owner_id', 'source_id', 'source_run', 'call_id']),
    db.schema.createIndex('agent_peer_waits_ready').on('agent_peer_waits').columns(['resolution', 'check_ms']),
  ],
} as const satisfies LogicalMigration
