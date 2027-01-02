import { CompiledQuery } from 'kysely'
import type { LogicalMigration } from './plan.js'

const statement = (ddl: string) => ({ compile: () => CompiledQuery.raw(ddl) })
const live = "actor_type='web' AND status IN ('active','undone')"
const activeOwner = `${live} AND user_id=NEW.user_id`
const unjournaled = 'NOT EXISTS (SELECT 1 FROM project_undo_journals j WHERE j.user_id=undo_operations.user_id AND j.operation_id=undo_operations.id)'
const terminal = "status='expired', before_state='{}', after_state='{}', base_versions='{}'"
export const contextIndex = 'ix_undo_live_context'
export const accountIndex = 'ix_undo_live_account'
export const undoRetentionTrigger = 'undo_retain_after_insert'
export const undoJournalGuard = 'undo_protect_open_journal'

function accounting(engine: 'sqlite' | 'postgres') {
  const bytes = (column: string) => engine === 'sqlite' ? `length(CAST(${column} AS BLOB))` : `octet_length(${column}::text)`
  const inline = ['before_state', 'after_state', 'base_versions'].map(bytes).join('+')
  const file = engine === 'postgres' ? `CASE WHEN resource='files' AND CAST(artifact_refs AS text)<>'{}'
    THEN COALESCE((SELECT sum((value->>'size_bytes')::bigint) FROM json_each(before_state->'items')),0)
      + COALESCE((SELECT sum((value->>'size_bytes')::bigint) FROM json_each(after_state->'items')),0)
    ELSE 0 END` : '0'
  return { inline, file }
}

function limits(engine: 'sqlite' | 'postgres', inserting: boolean) {
  const scope = inserting ? activeOwner : live
  const eligible = engine === 'postgres' ? `${scope} AND ${unjournaled}` : scope
  const { inline, file } = accounting(engine)
  const order = inserting ? 'max(CASE WHEN id=NEW.id THEN 1 ELSE 0 END) DESC, max(created_at) DESC' : 'max(created_at) DESC'
  const key = '(user_id,undo_context_id,group_id)'
  const groups = `SELECT user_id,undo_context_id,group_id, sum(${inline}) bytes, sum(${file}) file_bytes,
    row_number() OVER (PARTITION BY user_id,undo_context_id ORDER BY ${order},group_id DESC) AS position
    FROM undo_operations WHERE ${scope} GROUP BY user_id,undo_context_id,group_id`
  return `
    UPDATE undo_operations SET ${terminal}, failure_code='retention_group_limit' WHERE ${eligible} AND ${key} IN (
      SELECT user_id,undo_context_id,group_id FROM (${groups}) grouped WHERE position>10
    );
    UPDATE undo_operations SET ${terminal}, failure_code='retention_account_budget' WHERE ${eligible} AND ${key} IN (
      SELECT user_id,undo_context_id,group_id FROM (${groups}) grouped WHERE bytes>16777216 OR file_bytes>268435456
    );
    UPDATE undo_operations SET ${terminal}, failure_code='retention_account_budget' WHERE ${eligible} AND ${key} IN (
      SELECT user_id,undo_context_id,group_id FROM (
        SELECT user_id,undo_context_id,group_id,
          sum(sum(${inline})) OVER newest AS total_bytes,
          sum(sum(${file})) OVER newest AS total_file_bytes
        FROM undo_operations WHERE ${scope} GROUP BY user_id,undo_context_id,group_id
        WINDOW newest AS (PARTITION BY user_id ORDER BY ${order}, undo_context_id DESC,group_id DESC ROWS UNBOUNDED PRECEDING)
      ) grouped WHERE total_bytes>16777216 OR total_file_bytes>268435456
    );`
}

function retain(engine: 'sqlite' | 'postgres') {
  const expired = engine === 'sqlite' ? 'julianday(expires_at)<=julianday(NEW.created_at)' : 'expires_at<=NEW.created_at'
  const safe = engine === 'postgres' ? `AND ${unjournaled}` : ''
  return `
    UPDATE undo_operations SET ${terminal}, failure_code=
      CASE WHEN ${expired} THEN 'retention_expired' ELSE 'redo_cleared_by_new_operation' END
      WHERE ${activeOwner} AND (${expired} OR (undo_context_id=NEW.undo_context_id AND status='undone')) ${safe};
    UPDATE undo_operations SET ${terminal} WHERE user_id=NEW.user_id AND undo_context_id=NEW.undo_context_id
      AND status='expired' AND failure_code='redo_cleared_by_new_operation'
      AND (CAST(before_state AS text)<>'{}' OR CAST(after_state AS text)<>'{}' OR CAST(base_versions AS text)<>'{}') ${safe};
    ${limits(engine, true)}`
}

function compactState(engine: 'sqlite' | 'postgres', side: 'before_state' | 'after_state', other: string) {
  const guards = "'id','kind','version','deleted_at','canvas_id','node_id','src_node_id','dst_node_id'"
  if (engine === 'postgres') return `jsonb_set(${side}::jsonb, '{items}', coalesce((
    SELECT jsonb_object_agg(item.key, CASE WHEN NOT ((${other}::jsonb->'items') ? item.key) THEN item.value ELSE coalesce((
      SELECT jsonb_object_agg(field.key,field.value) FROM jsonb_each(item.value) field
      WHERE (field.key IN (${guards}) OR field.value IS DISTINCT FROM ${other}::jsonb->'items'->item.key->field.key)
        AND NOT (resource='mind' AND field.key='content_plain' AND jsonb_typeof(item.value->'content_md')='string'
          AND jsonb_typeof(${other}::jsonb->'items'->item.key->'content_md')='string')
    ),'{}'::jsonb) END) FROM jsonb_each(${side}::jsonb->'items') item),'{}'::jsonb))::json`
  return `json_set(${side}, '$.items', json((
    SELECT json_group_object(item.key, json(CASE WHEN (${other}->'items'->item.key) IS NULL THEN item.value ELSE (
      SELECT json_group_object(field.key,json(item.value->field.key)) FROM json_each(item.value) field
      WHERE (field.key IN (${guards}) OR (item.value->field.key) IS NOT (${other}->'items'->item.key->field.key))
        AND NOT (resource='mind' AND field.key='content_plain' AND json_type(item.value,'$.content_md') IS 'text'
          AND json_type(${other}->'items'->item.key,'$.content_md') IS 'text')
    ) END)) FROM json_each(${side},'$.items') item)))`
}

function migrateRows(engine: 'sqlite' | 'postgres') {
  const expired = engine === 'sqlite' ? "julianday(expires_at)<=julianday('now')" : 'expires_at<=CURRENT_TIMESTAMP'
  return [
    statement(`UPDATE undo_operations SET ${terminal}, failure_code=coalesce(failure_code,'retention_expired')
      WHERE status='expired' OR ${expired}`),
    statement(`UPDATE undo_operations SET before_state=${compactState(engine, 'before_state', 'after_state')},
      after_state=${compactState(engine, 'after_state', 'before_state')}
      WHERE ${live} AND action='update' AND resource IN ('mind','projects','calendar')`),
    ...limits(engine, false).trim().split(/;\s*/u).filter(Boolean).map(statement),
  ]
}

export const undoRetention = {
  id: '0109_undo_retention',
  targets: ['sqlite', 'postgres'],
  prerequisites: ['undo_operations'],
  indexes: [contextIndex, accountIndex],
  triggers: [undoRetentionTrigger],
  build: () => [
    statement(`CREATE INDEX ${contextIndex} ON undo_operations (user_id,undo_context_id,created_at DESC,group_id) WHERE ${live}`),
    statement(`CREATE INDEX ${accountIndex} ON undo_operations (user_id,created_at DESC) WHERE ${live}`),
  ],
  after: {
    sqlite: () => [...migrateRows('sqlite'), statement(`CREATE TRIGGER ${undoRetentionTrigger} AFTER INSERT ON undo_operations
      WHEN NEW.actor_type='web' AND NEW.status='active' BEGIN ${retain('sqlite')} END`)],
    postgres: () => [
      statement(`DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM project_undo_journals) THEN
          RAISE EXCEPTION '请先恢复未结算的项目撤销文件日志';
        END IF;
      END $$`),
      ...migrateRows('postgres'),
      statement(`CREATE FUNCTION gugu_undo_retain_after_insert() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
        BEGIN
          IF TG_OP='UPDATE' THEN
            IF EXISTS (SELECT 1 FROM project_undo_journals j WHERE j.user_id=OLD.user_id AND j.operation_id=OLD.id) THEN
              RETURN NULL;
            END IF;
            RETURN NEW;
          END IF;
          PERFORM pg_advisory_xact_lock(hashtextextended('gugu-undo:' || NEW.user_id::text, 0));
          ${retain('postgres')}
          RETURN NEW;
        END $$`),
      statement(`CREATE TRIGGER ${undoRetentionTrigger} AFTER INSERT ON undo_operations FOR EACH ROW
        WHEN (NEW.actor_type='web' AND NEW.status='active') EXECUTE FUNCTION gugu_undo_retain_after_insert()`),
      statement(`CREATE TRIGGER ${undoJournalGuard} BEFORE UPDATE OF status ON undo_operations FOR EACH ROW
        WHEN (NEW.status='expired' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION gugu_undo_retain_after_insert()`),
    ],
  },
} as const satisfies LogicalMigration
