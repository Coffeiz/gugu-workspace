import { contextIndex, accountIndex, undoRetentionTrigger, undoJournalGuard } from '../migrations/0109_undo_retention.js'
import { inboxNames, inboxRevision } from '../migrations/0105_agent_inbox_deliveries.js'
import { sessionRevision, sessionTables } from '../migrations/0080_agent_sessions.js'
import type { Pool } from 'pg'
import type { MigrationAction } from '../shared/command.js'
import { postgresBaselineSql, postgresBaselineTables, postgresBaselineFunctions } from '../migrations/baseline/postgres-schema.js'
import { conversationRoleSequenceIndex } from '../migrations/0049_conversation_role_sequence.js'
import { logicalMigrations } from '../migrations/catalog.js'
import { summaryOrderIndex, sessionAnchorSeqIndex } from '../migrations/0108_agent_message_history_indexes.js'
import { compileLogicalMigrations, type LogicalMigration } from '../migrations/plan.js'
import { definePostgresMigration, runPostgresMigrations } from './runner.js'
import { installedContactSyncTriggers, installedPublicSyncTriggers } from './sync-triggers.js'

const contactConstraints = ['projects.projects_contact_id_fkey', 'calendar_events.calendar_events_contact_id_fkey']
const inboxStage = { revision: inboxRevision, renamedTables: inboxNames }
const renameStage = { revision: sessionRevision, renamedTables: sessionTables }
// 0081 删除了基线 workspaces 的第七列 enabled，两份历史指纹都保留其空位。
const workspaceSlot = { revision: '0081_workspace_lifecycle', table: 'workspaces', position: 7 }
const settingsStage = { revision: '0090_session_model_preferences', addedFields: ['agent_sessions.model_config_version'] }
const credentialStage = {
  revision: '0102_drop_credential_reasoning_effort',
  removedFields: ['user_provider_credentials.reasoning_effort'],
}
const baseline = definePostgresMigration({
  removedColumnSlot: workspaceSlot,
  revision: '0000_baseline',
  sql: postgresBaselineSql,
  tables: postgresBaselineTables,
  functions: postgresBaselineFunctions,
  downstreamFields: contactConstraints,
  downstreamIndexes: [conversationRoleSequenceIndex, summaryOrderIndex, sessionAnchorSeqIndex, contextIndex, accountIndex],
  async downstreamTriggers(client) {
    const known = await installedPublicSyncTriggers(client)
    const { rows } = await client.query<{ definition: string }>(`SELECT pg_get_triggerdef(t.oid) AS definition
      FROM pg_trigger t WHERE t.tgrelid=to_regclass(format('%I.undo_operations',current_schema())) AND t.tgname=ANY($1::text[])`, [[undoRetentionTrigger, undoJournalGuard]])
    return [...known, ...rows.map(row => row.definition)]
  },
  downstreamStages: [
    renameStage,
    settingsStage,
    credentialStage,
    { revision: '0084_relay_usage', addedFields: ['agent_usage.relay_call_id', 'agent_usage.relay_report'] },
    { revision: workspaceSlot.revision, removedFields: ['workspaces.enabled'] },
    { revision: '0052_contact_address', addedFields: ['clients.address'] },
    { revision: '0054_im_group_disabled_notices', addedFields: ['user_bots.group_disabled_epoch'] },
    { revision: '0057_subagent_wait_deadline', addedFields: ['agent_subagent_waits.deadline_ms'] },
    { revision: '0072_scheduled_task_model', addedFields: ['conversation_sessions.model_id', 'scheduled_tasks.model_id'] },
    { revision: '0076_contact_links', addedFields: ['projects.contact_id', 'calendar_events.contact_id'] },
    // 0079 给消息表加来源列会改变基线结构指纹，登记下游阶段以便账本随迁移刷新。
    { revision: '0079_conversation_message_origin', addedFields: ['conversation_messages.origin'] },
  ],
})

export function checkPostgresBaseline(pool: Pick<Pool, 'connect'>): Promise<'applied' | 'pending'> {
  // 只读检查不会产生 apply 模式的 unchanged 状态。
  return migratePostgres(pool, 'check') as Promise<'applied' | 'pending'>
}

export function definePostgresLogicalMigrations(items: readonly LogicalMigration[]) {
  return compileLogicalMigrations('postgres', items).map(item => definePostgresMigration({
    revision: item.id, sql: item.checksumInput, statements: item.statements,
    tables: item.tables ?? [], createdObjects: item.createdObjects,
    ...(item.id === workspaceSlot.revision ? { removedColumnSlot: workspaceSlot } : {}),
    ...(item.id === '0076_contact_links' ? { trackedFields: ['projects.contact_id', 'calendar_events.contact_id', ...contactConstraints] } : {}),
    ...(item.id === '0052_contact_address' ? { downstreamTriggers: installedContactSyncTriggers } : {}),
    ...([...item.tables ?? [], ...item.prerequisites ?? []].some(name => Object.hasOwn(sessionTables, name) || name === 'chat_attachments')
      ? { downstreamStages: [renameStage] } : {}),
    // 0086 为 0085 管理的表增加并发槽位，提交迁移时同步更新已有结构指纹。
    ...(item.id === '0085_background_shell' ? {
      downstreamStages: [{ revision: '0086_background_slots', addedFields: ['agent_background_tasks.slot'] }],
    } : {}),
    ...(item.id === sessionRevision ? {
      absentTables: Object.keys(sessionTables), downstreamStages:[settingsStage, inboxStage],
      // 0108 在 agent_messages（0080 改名的 conversation_messages）上补建索引，
      // 属于后续迁移追加的对象，需从 0080 的结构指纹中排除。
      downstreamIndexes: [summaryOrderIndex, sessionAnchorSeqIndex],
    } : {}),
    ...(item.id === credentialStage.revision ? { absentFields: credentialStage.removedFields } : {}),
    ...(item.id === '0078_conversation_session_send_receipts' ? { downstreamStages: [renameStage, inboxStage] } : {}),
    ...(item.id === inboxRevision ? { absentTables: Object.keys(inboxNames) } : {}),
    indexes: item.indexes, prerequisites: item.prerequisites,
    ...(item.id === '0109_undo_retention' ? {
      tables: ['undo_operations'], createdObjects: [contextIndex, accountIndex], functions: ['gugu_undo_retain_after_insert'],
    } : {}),
  }))
}

export const postgresMigrations = [baseline, ...definePostgresLogicalMigrations(logicalMigrations)]

export function migratePostgres(pool: Pick<Pool, 'connect'>, action: MigrationAction) {
  return runPostgresMigrations(pool, action, postgresMigrations)
}

export { PostgresMigrationError } from './runner.js'

/** 宿主管理独立迁移目录。连接的当前 schema 决定迁移账本所在位置。 */
export { definePostgresMigration, runPostgresMigrations }
