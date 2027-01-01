import { createSqliteAgentAdmission } from '../sqlite/admission.js'
import { createSqlAgentInteractionHistory } from '@gugu/agent-store/sessions/interaction-history'
import { readDelegatedPromptBindings } from '@gugu/agent-store/subagent/delegated-bindings'
import { readActivity } from '@gugu/agent-store/sessions/activity'
import { cancelVerifiedDesktopSession as cancel } from '@gugu/agent-store/sessions/verified-cancel'
import { ownsSessionDispatch, withdrawQueuedDelivery } from '@gugu/agent-store/sessions/cancellation'
import { withSessionDecisions as decisions } from '@gugu/core/sessions/decisions'
import { createSqliteAgentExecutionPhaseReader, deleteDesktopAgentSession as remove, manageDesktopSessionGoal as goal,
  readDesktopAgentMessages as messages, readDesktopAgentHistoryPage as page } from '@gugu/core/sessions/desktop'

/** 领域代码不持有具体 Store。所有控制操作使用调用方传入的原事务。 */
const history = { readDelegatedPromptBindings, createSqlAgentInteractionHistory }
export const readDesktopAgentHistoryPage = page.bind(null, history)
export const readDesktopAgentMessages = messages.bind(null, history)
export const manageDesktopSessionGoal = goal.bind(null, { createSqliteAgentAdmission })
export const deleteDesktopAgentSession = remove.bind(null, { createSqliteAgentAdmission })
export const cancelVerifiedDesktopSession = cancel.bind(null, { createSqliteAgentAdmission, createSqliteAgentExecutionPhaseReader })
export function withSessionDecisions(base: Parameters<typeof decisions>[1], options: Parameters<typeof decisions>[2]) {
  return decisions({
    readActivity, ownsSessionDispatch, withdrawQueuedDelivery, createSqlAgentInteractionHistory,
  }, base, options)
}
