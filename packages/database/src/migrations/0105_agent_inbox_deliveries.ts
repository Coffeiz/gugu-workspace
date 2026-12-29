import { CompiledQuery } from 'kysely'
import type { LogicalMigration } from './plan.js'

export const inboxRevision = '0105_agent_inbox_deliveries'
export const inboxNames = { agent_session_send_receipts: 'agent_inbox_calls' }
const statement = (ddl: string) => ({ compile: () => CompiledQuery.raw(ddl) })

// 同一投递可有多次工具调用。每次调用保留自己的幂等键，队列只拥有一份执行状态。
// 先复制原始投递，再通过复合外键验证所有重放的来源、消息和目标，缺失或冲突时整批回滚。
export const inboxDeliveries = {
  id: inboxRevision,
  targets: ['sqlite', 'postgres'],
  prerequisites: ['agent_sessions'],
  tables: ['agent_inbox_deliveries', 'agent_inbox_calls'],
  indexes: ['agent_inbox_target', 'agent_inbox_deadline'],
  refreshSqliteDefinitions: ['0078_conversation_session_send_receipts', '0080_agent_sessions'],
  build: () => [
    statement(`CREATE TABLE agent_inbox_deliveries (
      session_id INTEGER NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
      run_id TEXT NOT NULL, target_session_id INTEGER NOT NULL, message_id INTEGER NOT NULL,
      target_run_id TEXT NOT NULL, dispatch TEXT NOT NULL,
      inbox_id TEXT UNIQUE, wake_at_ms BIGINT, consumed_run_id TEXT,
      PRIMARY KEY(session_id,target_run_id), UNIQUE(session_id,target_run_id,target_session_id,message_id)
    )`),
    statement(`CREATE TABLE agent_inbox_calls (
      session_id INTEGER NOT NULL, run_id TEXT NOT NULL, round_id TEXT NOT NULL, tool_call_id TEXT NOT NULL,
      target_session_id INTEGER NOT NULL, message_id INTEGER NOT NULL, target_run_id TEXT NOT NULL,
      PRIMARY KEY(session_id,run_id,round_id,tool_call_id),
      FOREIGN KEY(session_id,target_run_id,target_session_id,message_id)
        REFERENCES agent_inbox_deliveries(session_id,target_run_id,target_session_id,message_id) ON DELETE CASCADE
    )`),
    statement(`INSERT INTO agent_inbox_deliveries(session_id,run_id,target_session_id,message_id,target_run_id,dispatch)
      SELECT session_id,run_id,target_session_id,message_id,target_run_id,dispatch
      FROM agent_session_send_receipts WHERE dispatch<>'replayed'`),
    statement(`INSERT INTO agent_inbox_calls
      SELECT session_id,run_id,round_id,tool_call_id,target_session_id,message_id,target_run_id
      FROM agent_session_send_receipts`),
    statement('CREATE INDEX agent_inbox_target ON agent_inbox_deliveries(target_session_id,dispatch,message_id)'),
    statement('CREATE INDEX agent_inbox_deadline ON agent_inbox_deliveries(wake_at_ms) WHERE wake_at_ms IS NOT NULL'),
    statement('DROP TABLE agent_session_send_receipts'),
  ],
} as const satisfies LogicalMigration
