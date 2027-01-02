import type { RunIdentity } from '../../models.js'
import type { RunStore, SubagentFinal } from '../../ports.js'
import type { TransferDeliveryPort } from '../../attachments/transfer.js'
import type { DelegatedAgentOutcome } from '../contracts.js'
import type { SubagentDeliveryEntry, SubagentDeliveryStatus, SubagentDeliveryView, SubagentSavedLaunch } from './common.js'

/**
 * 子运行准入登记：与派单落库同事务，由宿主按自身存储登记子运行。
 * 属于跨边界回调，宿主实现不得在此开启新事务。
 */
export type SubagentRunRegistrar<TTx = unknown> = (tx: TTx, child: RunIdentity) => Promise<void>

/** 交付状态读取端口。实现持有 SQL、方言与加密；端口不携带密钥，也不暴露数据库类型。 */
export interface SubagentDeliveryReadPort<TDb = unknown> {
  read(parent: RunIdentity, childId: string, runId?: string): Promise<SubagentDeliveryView | null>
  readOutcomeByExecution(recipient: RunIdentity, childRunId: string, childId: string): Promise<({ childId: string } & DelegatedAgentOutcome) | null>
  readLaunch(parent: RunIdentity, runId: string, includeTerminal?: boolean): Promise<SubagentSavedLaunch | null>
  readBackgroundWaitTarget(caller: RunIdentity, childId: string, runId?: string): Promise<{ parentRunId: string; status: 'queued' | 'running'; deliveryKey?: string } | null>
  /** reader 只能是调用方已持有的连接或事务；实现不得另开事务。 */
  findWaitingInteraction(parent: RunIdentity, promptId: number, reader?: TDb): Promise<{ identity: RunIdentity; interactionId: string } | null>
  interactionPrompt(child: RunIdentity, interactionId: string): Promise<{ id: number; status: string; expires_at: Date | string } | undefined>
  resolveChildSession(caller: RunIdentity, childId: string): Promise<{ parent: RunIdentity; delivery: SubagentDeliveryView } | null>
  resolveWaitTarget(caller: RunIdentity, childId: string, runId?: string): Promise<{ parent: RunIdentity; delivery: SubagentDeliveryView } | null>
  listChildSessions(caller: RunIdentity, limit?: number, after?: { updatedAt: string; childId: string }): Promise<readonly SubagentDeliveryEntry[]>
  listChildRuns(origin: RunIdentity, childId: string, runId: string): Promise<readonly { parent: RunIdentity; runId: string; updatedAt: string }[]>
  list(parent: RunIdentity): Promise<readonly SubagentDeliveryEntry[]>
  activeExecutions(parent: RunIdentity): Promise<readonly RunIdentity[]>
  hasPending(parent: RunIdentity, excluded?: readonly string[]): Promise<boolean>
  isPending(parent: RunIdentity, childId: string, runId?: string): Promise<boolean>
  childIdentity(parent: RunIdentity, runId: string): Promise<RunIdentity | null>
  pending(parent: RunIdentity): Promise<readonly SubagentFinal[]>
}

/** 可加入外层事务：tx 由调用方持有，实现不得自行开启事务。 */
export interface SubagentDeliveryTransactionalPort<TTx = unknown> {
  commitTerminal(tx: TTx, child: RunIdentity, parent: RunIdentity, outcome: DelegatedAgentOutcome): Promise<boolean>
  pruneConsumed(tx: TTx, parent: RunIdentity, throughCheckpointVersion: number): Promise<number>
  markConsumedBatch(tx: TTx, parent: RunIdentity, ids: readonly string[], checkpointVersion: number): Promise<boolean>
  setChildWait(tx: TTx, parent: RunIdentity, childId: string | null, deadline: number | null): Promise<void>
}

/** 自持事务：实现自行开启事务边界，调用方不得传入外层事务。 */
export interface SubagentDeliveryOwnTransactionPort {
  admit(parent: RunIdentity, callId: string, request: string, launch: SubagentSavedLaunch): Promise<{ childId: string; runId: string; status: SubagentDeliveryStatus; updatedAt: string; created: boolean }>
  continueChildSession(parent: RunIdentity, childId: string, callId: string, launch: SubagentSavedLaunch, transfer?: TransferDeliveryPort, expectedRunId?: string): Promise<{ runId: string; created: boolean } | null>
  /** 事务边界按方言分叉（sqlite 开事务、postgres 不开），属实现语义，端口不得统一。 */
  complete(parent: RunIdentity, childRunId: string, outcome: DelegatedAgentOutcome): Promise<boolean>
  repairTerminalDeliveries(store: Pick<RunStore<unknown>, 'read'>, ownerId?: string): Promise<void>
}

/** 子会话交付状态访问端口。 */
export interface SubagentDeliveryStatePort<TTx = unknown, TDb = unknown>
  extends SubagentDeliveryReadPort<TDb>, SubagentDeliveryTransactionalPort<TTx>, SubagentDeliveryOwnTransactionPort {}

/** 交付模块的独立事务函数：不属于任何存储实例。 */
export interface SubagentDeliveryModulePort<TTx = unknown> {
  markSubagentExecutionRunning(tx: TTx, identity: RunIdentity, now: string): Promise<void>
}
