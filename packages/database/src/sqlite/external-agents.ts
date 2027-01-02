import { externalQuestionIndexes } from '../migrations/0111_external_question_indexes.js'
import { externalQuestions } from '../migrations/0110_external_questions.js'
import { externalFailure } from '../migrations/0107_external_failure.js'
import { externalDeliveryTimes } from '../migrations/0105_external_delivery_times.js'
import { externalWaits } from '../migrations/0104_external_waits.js'
import { externalQueue } from '../migrations/0099_external_queue.js'
import { externalApproval } from '../migrations/0094_external_approval.js'
import { externalMcp } from '../migrations/0092_external_mcp.js'
import {externalPreferences} from '../migrations/0089_external_preferences.js'
import type { DatabaseSync } from 'node:sqlite'
import { externalAgents } from '../migrations/0088_external_agents.js'
import { migrateSqliteLogical } from './logical-migrations.js'

// Core 独占主库。外部会话使用账号目录中的独立账本，沿用逻辑迁移校验和事务。
export function migrateExternalAgents(db: DatabaseSync, action: 'apply' | 'check') {
  return migrateSqliteLogical(db, action, [externalAgents, externalPreferences, externalMcp, externalApproval, externalQueue, externalWaits, externalDeliveryTimes, externalFailure, externalQuestions, externalQuestionIndexes])
}
