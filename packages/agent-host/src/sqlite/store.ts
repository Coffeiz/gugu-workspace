import { bindConsumedReports } from '@gugu/agent-store/sessions/reports'
import { wakeSessionTracking } from '@gugu/core/host/worker-sessions'
import { finishWorkspaceChange } from '@gugu/core/host/worker-sessions'
import { createSqlAgentPendingQueue } from '@gugu/core/host/worker-sessions'
import { claimDesktopChatAttachments } from '@gugu/core/host/worker-attachments'
import { createSqliteAgentRunStore as createStore, type SqliteSessionEffects } from '@gugu/agent-store/run/sqlite/store'
export { createSqliteAgentRunLeasePort, type PreviousSqliteCheckpoint } from '@gugu/agent-store/run/sqlite/store'

/** 会话域只提供事务内操作。Agent Store 持有版本与租约。 */
export function sessionEffects(db: Parameters<typeof createStore>[1]): SqliteSessionEffects {
  const pending = createSqlAgentPendingQueue(db, 'sqlite', {})
  return {
    bindConsumedReports, finishWorkspaceChange, wakeSessionTracking,
    readSteered: id => pending.readSteered(id.ownerId, Number(id.sessionId), id.runId),
    consumeSteered: (tx, id, keys) => pending.consumeSteered(tx, id.ownerId, Number(id.sessionId), id.runId, keys,
      (messageId, ids) => claimDesktopChatAttachments(tx, id.ownerId, messageId, ids, Number(id.sessionId))),
  }
}

export function createSqliteAgentRunStore<C>(db: Parameters<typeof createStore<C>>[1],
  secret: string, options: Parameters<typeof createStore<C>>[3]) {
  return createStore<C>(sessionEffects(db), db, secret, options)
}
