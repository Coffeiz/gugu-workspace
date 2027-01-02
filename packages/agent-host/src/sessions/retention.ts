import type { Kysely } from 'kysely'
import { createSqlSessionHistoryTrimmer as trimmer, createSessionHistoryMaintenance as maintenance,
  type SessionAttachmentCleanup } from '@gugu/core/agent-sessions'
import { pruneSettledPrompts } from '@gugu/agent-store/sessions/lifecycle'

/** 由会话域决定可回收的水位，Store 在同一个事务内清理交互记录。 */
export function createSqlSessionHistoryTrimmer<DB>(db: Kysely<DB>, backend: 'postgres' | 'sqlite',
  cleanup?: SessionAttachmentCleanup<DB>, ordinaryOnly = false) {
  return trimmer(pruneSettledPrompts, db, backend, cleanup, ordinaryOnly)
}

export function createSessionHistoryMaintenance<DB>(db: Kysely<DB>, backend: 'postgres' | 'sqlite',
  cleanup?: SessionAttachmentCleanup<DB>) {
  return maintenance(pruneSettledPrompts, db, backend, cleanup)
}
