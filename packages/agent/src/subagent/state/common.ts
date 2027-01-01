import type { TransferFile } from '../../attachments/transfer.js'
import type { DelegatedAgentLaunch, DelegatedAgentOutcome } from '../contracts.js'

/** 宿主会话存储方言。端口方法上必须显式传递，实现不得隐式降级到某一端。 */
export type SubagentDialect = 'sqlite' | 'postgres'

/** 子会话派单落库时保存的启动记录；childId 与 previousRunId 由存储层按实际绑定补齐。 */
export type SubagentSavedLaunch = Pick<DelegatedAgentLaunch, 'input' | 'modelIdentity' | 'modelId' | 'workspaceFingerprint' | 'childId' | 'previousRunId'> & { createdAt?: string }

export type SubagentDeliveryStatus = 'queued' | 'running' | DelegatedAgentOutcome['status']

/** 单次子执行的交付视图。 */
export interface SubagentDeliveryView {
  childId: string
  runId: string
  status: SubagentDeliveryStatus
  updatedAt: string
  consumed: boolean
  outcome: DelegatedAgentOutcome | null
}

export interface SubagentDeliveryEntry {
  parentRunId: string
  childId: string
  runId: string
  status: SubagentDeliveryStatus
  updatedAt: string
}

export type AgentInboxTarget = { childId: string } | { parent: true }

export interface SubagentInboxMessage {
  id: string
  message: string
  digest?: string
  files?: TransferFile[]
  target: AgentInboxTarget
}
