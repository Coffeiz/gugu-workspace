import type { RunIdentity } from '../models.js'
import type { RunStore } from '../ports.js'
import type { TransferFile } from '../attachments/transfer.js'
import type { DelegatedAgentLaunch, DelegatedAgentOutcome } from './contracts.js'
import type { SubagentDeliveryStatePort } from './state/delivery.js'
import type { SubagentInboxStatePort } from './state/inbox.js'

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

/** 子会话交付存储端口：编排层只依赖状态端口中与编排相关的子集，实现持有 SQL、方言与加密。 */
export interface SubagentDeliveryPort extends Pick<SubagentDeliveryStatePort,
  'admit' | 'read' | 'childIdentity' | 'readLaunch' | 'pending' | 'resolveChildSession' | 'resolveWaitTarget'
  | 'list' | 'listChildSessions' | 'listChildRuns' | 'continueChildSession' | 'activeExecutions'> {}

/** 父子会话收件箱端口。 */
export interface SubagentInboxPort extends Pick<SubagentInboxStatePort, 'send' | 'pending'> {}

/** 编排层依赖的全部宿主端口。 */
export interface SubagentServicePorts {
  deliveries: SubagentDeliveryPort
  inbox: SubagentInboxPort
  childCheckpoints: Pick<RunStore<unknown>, 'read'>
  requestCancellation(identity: RunIdentity): Promise<void>
  schedule(): Promise<void>
  parentBinding(identity: RunIdentity): Promise<{ agentId: string; modelIdentity: string; modelId?: string; workspaceFingerprint?: string } | null>
  authorizeResources(identity: RunIdentity, refs: readonly string[]): Promise<boolean>
}
