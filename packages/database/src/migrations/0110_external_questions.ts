import type { LogicalMigration } from './plan.js'

// 外部客户端专用账本。仅暂存可续接的普通题目，不存答案、权限参数和提交正文。
export const externalQuestions = {
  id: '0110_external_questions',
  targets: ['sqlite'],
  prerequisites: ['external_sessions', 'external_deliveries'],
  tables: ['external_questions', 'external_question_refs'],
  build: db => [
    db.schema.createTable('external_questions')
      .addColumn('request', 'text', c => c.primaryKey())
      .addColumn('delivery', 'text', c => c.notNull().references('external_deliveries.id').onDelete('cascade'))
      .addColumn('binding', 'text', c => c.notNull())
      .addColumn('card', 'text')
      .addColumn('outcome', 'text', c => c.notNull())
      .addColumn('expires', 'bigint', c => c.notNull()),
    db.schema.createTable('external_question_refs')
      .addColumn('ref', 'text', c => c.primaryKey())
      .addColumn('session', 'text', c => c.notNull().references('external_sessions.id').onDelete('cascade'))
      .addColumn('source', 'bigint', c => c.notNull())
      .addColumn('request', 'text', c => c.notNull())
      .addColumn('outcome', 'text', c => c.notNull())
      .addColumn('expires', 'bigint', c => c.notNull()),
  ],
} as const satisfies LogicalMigration
