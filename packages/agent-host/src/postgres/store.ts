import { bindConsumedReports } from '@gugu/agent-store/sessions/reports'
import { finishWorkspaceChange, wakeSessionTracking } from '@gugu/core/host/sessions'
import { withBorrowedAgentPostgres, withBorrowedPostgresQuery } from '@gugu/core/data'
import { createPostgresAgentPendingQueue } from '@gugu/core/agent-sessions'
import { AgentAttachmentClaimError, claimOwnedChatAttachments, projectOwnedChatAttachment, readOwnedChatAttachments } from '@gugu/core/sessions/postgres-attachments'
import { isPostgresUniqueViolation } from '@gugu/database/postgres/errors'
import { createPostgresAgentRunStore as createStore, type AgentRunStoreOptions } from '@gugu/agent-store/run/postgres/store'

/** WebHost 绑定当前连接上的会话和附件操作，提交与回滚统一由 Store 执行。 */
export function createPostgresAgentRunStore<C>(
  pool: Parameters<typeof createStore<C>>[0], secretKey: string, options: AgentRunStoreOptions<C>,
) {
  const pendingQueue = createPostgresAgentPendingQueue(pool, {})
  return createStore(pool, secretKey, options, {
    withBorrowedAgentPostgres, withBorrowedPostgresQuery,
    bindConsumedReports, finishWorkspaceChange, wakeSessionTracking, isPostgresUniqueViolation,
    readSteered: id => pendingQueue.readSteered(id.ownerId, Number(id.sessionId), id.runId),
    consumeSteered: (client, tx, identity, steeredInputKeys) =>
      pendingQueue.consumeSteered(tx, identity.ownerId, Number(identity.sessionId), identity.runId, steeredInputKeys,
      async (messageId, ids) => {
        const rows = await readOwnedChatAttachments(client, identity.ownerId, [...new Set(ids)])
        if (rows.length !== new Set(ids).size) throw new AgentAttachmentClaimError()
        await claimOwnedChatAttachments(client, identity.ownerId, messageId, ids)
        return rows.map(projectOwnedChatAttachment)
      }),
  })
}
