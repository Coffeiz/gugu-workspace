import type { RunIdentity } from '../../models.js'
import { dataContext } from '../../shared/core-contracts.js'
import { assertRunIdentity } from '../lifecycle/transition.js'

export function sqliteAgentRunScope(identity: RunIdentity) {
  assertRunIdentity(identity)
  const owner = dataContext(identity.ownerId).ownerId.replaceAll('-', '')
  return { owner, session: Number(identity.sessionId), run: identity.runId }
}

/** 仅在恢复时区分已失效的消息锚点和实际写入失败。 */
export class SqliteAgentHistoryAnchorMismatch extends Error {}
