import type { LogicalMigration } from './plan.js'

// 已安装的 0110 只建表，索引必须独立登记，保持旧账本的校验和与结构指纹。
export const externalQuestionIndexes = {
  id: '0111_external_question_indexes',
  targets: ['sqlite'],
  prerequisites: ['external_questions', 'external_question_refs'],
  indexes: ['external_questions_scope', 'external_question_refs_request'],
  build: db => [
    db.schema.createIndex('external_questions_scope').on('external_questions').columns(['binding','outcome','expires']),
    db.schema.createIndex('external_question_refs_request').on('external_question_refs').columns(['session','request']),
  ],
} as const satisfies LogicalMigration
