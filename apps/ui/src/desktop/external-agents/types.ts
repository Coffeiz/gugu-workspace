export type * from '@gugu/external-agents/contracts'

import type { ExternalSessionSummary as SessionSummary } from '@gugu/external-agents/contracts'

export interface ExternalSessionSummary extends SessionSummary {
  guguSource?: string
  guguGroup?: boolean
}
