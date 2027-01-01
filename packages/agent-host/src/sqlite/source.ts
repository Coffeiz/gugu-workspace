import { readAgentSessionContext, projectAgentSessionGoal } from '@gugu/core/host/worker-sessions'
import { readDesktopTurnReferences, resolveDesktopChatReferences } from '@gugu/core/host/worker-sessions'
import { integer } from '@gugu/core/host/worker-data'
import { createSqliteAgentSessionSource as create } from '@gugu/agent-store/context/source'
export { applySqliteAgentSnapshot, preserveSqliteSessionControls } from '@gugu/agent-store/context/source'

export const createSqliteAgentSessionSource = create.bind(null, {
  integer, readAgentSessionContext, projectAgentSessionGoal, readDesktopTurnReferences, resolveDesktopChatReferences,
})
