import type { RunIdentity } from '../models.js'
import type { RunStore } from '../ports.js'
import type { SubagentDeliveryStatePort } from './state/delivery.js'
import type { SubagentInboxStatePort } from './state/inbox.js'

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
