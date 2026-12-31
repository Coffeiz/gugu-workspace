import { CompiledQuery } from 'kysely'
import type { LogicalMigration } from './plan.js'

const statement = (ddl: string) => ({ compile: () => CompiledQuery.raw(ddl) })

export const summaryOrderIndex = 'ix_agent_messages_summary_order'
export const sessionAnchorSeqIndex = 'ix_agent_messages_session_anchor_seq'

/**
 * 为长会话历史准备与压缩查询补齐部分表达式索引：
 * - ix_agent_messages_summary_order：直接定位会话最新 summary（避免扫描整段历史并排序）
 * - ix_agent_messages_session_anchor_seq：按有效水位只扫描未覆盖尾部正文
 */
export const agentMessageHistoryIndexes = {
  id: '0108_agent_message_history_indexes',
  targets: ['sqlite', 'postgres'],
  prerequisites: ['agent_messages'],
  indexes: [summaryOrderIndex, sessionAnchorSeqIndex],
  build: () => [
    statement(
      `CREATE INDEX IF NOT EXISTS ix_agent_messages_summary_order ON agent_messages (session_id, (coalesce(history_anchor_seq, message_seq)) DESC, (history_anchor_seq IS NULL) DESC, message_seq DESC) WHERE role = 'summary'`,
    ),
    statement(
      `CREATE INDEX IF NOT EXISTS ix_agent_messages_session_anchor_seq ON agent_messages (session_id, (coalesce(history_anchor_seq, message_seq)), message_seq) WHERE role <> 'summary'`,
    ),
  ],
} as const satisfies LogicalMigration
