import type { RunIdentity } from '../models.js'
import type { RunStore, SubagentFinal } from '../ports.js'
import type { TransferDeliveryPort, TransferFile } from '../attachments/transfer.js'
import type { DelegatedAgentLaunch, DelegatedAgentOutcome } from './contracts.js'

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

/** 子会话交付存储端口。实现持有 SQL、方言与加密，编排只依赖本接口。 */
export interface SubagentDeliveryPort {
  admit(parent: RunIdentity, callId: string, request: string, launch: SubagentSavedLaunch): Promise<{ childId: string; runId: string; status: SubagentDeliveryStatus; updatedAt: string; created: boolean }>
  read(parent: RunIdentity, childId: string, runId?: string): Promise<SubagentDeliveryView | null>
  childIdentity(parent: RunIdentity, runId: string): Promise<RunIdentity | null>
  readLaunch(parent: RunIdentity, runId: string, includeTerminal?: boolean): Promise<SubagentSavedLaunch | null>
  pending(parent: RunIdentity): Promise<readonly SubagentFinal[]>
  resolveChildSession(caller: RunIdentity, childId: string): Promise<{ parent: RunIdentity; delivery: SubagentDeliveryView } | null>
  resolveWaitTarget(caller: RunIdentity, childId: string, runId?: string): Promise<{ parent: RunIdentity; delivery: SubagentDeliveryView } | null>
  list(parent: RunIdentity): Promise<readonly SubagentDeliveryEntry[]>
  listChildSessions(caller: RunIdentity, limit?: number, after?: { updatedAt: string; childId: string }): Promise<readonly SubagentDeliveryEntry[]>
  listChildRuns(origin: RunIdentity, childId: string, runId: string): Promise<readonly { parent: RunIdentity; runId: string; updatedAt: string }[]>
  continueChildSession(parent: RunIdentity, childId: string, callId: string, launch: SubagentSavedLaunch, transfer?: TransferDeliveryPort, expectedRunId?: string): Promise<{ runId: string; created: boolean } | null>
  activeExecutions(parent: RunIdentity): Promise<readonly RunIdentity[]>
}

/** 父子会话收件箱端口。 */
export interface SubagentInboxPort {
  send(sender: RunIdentity, target: AgentInboxTarget, callId: string, message: string, replayOnly?: boolean, transfer?: TransferDeliveryPort, expectedRunId?: string): Promise<{ messageId: string; run_id?: string } | null>
  pending(recipient: RunIdentity): Promise<readonly SubagentInboxMessage[]>
}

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
