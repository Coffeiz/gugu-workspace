import { CompiledQuery } from 'kysely'
import type { LogicalMigration } from './plan.js'

// 原生会话在独立账本中，不能伪造 agent_sessions 行。内置来源仍要验证归属并级联删除。
export const nativeInbox = {
  id: '0106_native_inbox',
  targets: ['sqlite'],
  prerequisites: ['agent_inbox_calls', 'agent_inbox_deliveries'],
  tables: ['agent_inbox_deliveries', 'agent_inbox_calls'],
  indexes: ['agent_inbox_native'],
  triggers: ['agent_inbox_parent', 'agent_inbox_cleanup'],
  refreshSqliteDefinitions: [
    '0078_conversation_session_send_receipts',
    '0080_agent_sessions',
    '0105_agent_inbox_deliveries',
  ],
  build: () =>
    [
      'ALTER TABLE agent_inbox_calls RENAME TO old_inbox_calls',
      'ALTER TABLE agent_inbox_deliveries RENAME TO old_inbox_deliveries',
      `CREATE TABLE agent_inbox_deliveries (
      session_id INTEGER NOT NULL, run_id TEXT NOT NULL, target_session_id INTEGER NOT NULL,
      message_id INTEGER NOT NULL, target_run_id TEXT NOT NULL, dispatch TEXT NOT NULL,
      inbox_id TEXT UNIQUE, wake_at_ms BIGINT, consumed_run_id TEXT,
      native_owner TEXT, binding TEXT, intent TEXT, batch TEXT, im_binding TEXT,
      CHECK(session_id<=2147483647 OR native_owner IS NOT NULL),
      PRIMARY KEY(session_id,target_run_id), UNIQUE(session_id,target_run_id,target_session_id,message_id)
    )`,
      `CREATE TABLE agent_inbox_calls (
      session_id INTEGER NOT NULL, run_id TEXT NOT NULL, round_id TEXT NOT NULL, tool_call_id TEXT NOT NULL,
      target_session_id INTEGER NOT NULL, message_id INTEGER NOT NULL, target_run_id TEXT NOT NULL,
      PRIMARY KEY(session_id,run_id,round_id,tool_call_id),
      FOREIGN KEY(session_id,target_run_id,target_session_id,message_id)
        REFERENCES agent_inbox_deliveries(session_id,target_run_id,target_session_id,message_id) ON DELETE CASCADE
    )`,
      'INSERT INTO agent_inbox_deliveries SELECT *,NULL,NULL,NULL,NULL,NULL FROM old_inbox_deliveries',
      'INSERT INTO agent_inbox_calls SELECT * FROM old_inbox_calls',
      'DROP TABLE old_inbox_calls',
      'DROP TABLE old_inbox_deliveries',
      'CREATE INDEX agent_inbox_target ON agent_inbox_deliveries(target_session_id,dispatch,message_id)',
      'CREATE INDEX agent_inbox_deadline ON agent_inbox_deliveries(wake_at_ms) WHERE wake_at_ms IS NOT NULL',
      'CREATE INDEX agent_inbox_native ON agent_inbox_deliveries(native_owner,target_session_id,dispatch,message_id)',
      `CREATE TRIGGER agent_inbox_parent BEFORE INSERT ON agent_inbox_deliveries
      WHEN NEW.session_id<=2147483647 AND NOT EXISTS (SELECT 1 FROM agent_sessions WHERE id=NEW.session_id)
      BEGIN SELECT RAISE(ABORT,'来源会话不存在'); END`,
      `CREATE TRIGGER agent_inbox_cleanup AFTER DELETE ON agent_sessions BEGIN
      DELETE FROM agent_inbox_messages WHERE message_id IN
        (SELECT inbox_id FROM agent_inbox_deliveries WHERE session_id=OLD.id OR target_session_id=OLD.id);
      DELETE FROM agent_inbox_deliveries WHERE session_id=OLD.id OR target_session_id=OLD.id;
    END`,
    ].map((ddl) => ({ compile: () => CompiledQuery.raw(ddl) })),
} as const satisfies LogicalMigration
