export type * from '@gugu/external-agents/contracts'

import type { ExternalSessionSummary as SessionSummary } from '@gugu/external-agents/contracts'

export interface ExternalSessionSummary extends SessionSummary {
  guguSource?: string
  guguGroup?: boolean
  /** 内置咕咕会话的最后助手消息版本，供复用 GuguChat 未读徽标。 */
  lastAssistantId?: number
}
