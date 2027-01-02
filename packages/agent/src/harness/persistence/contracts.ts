import type { Lease, RunCheckpoint, RunEvent, RunIdentity } from '../../models.js'

/** 一次带租约的写入。两种方言共同消费，不能跨版本复用。 */
export interface CommitPlan<C> {
  readonly identity: RunIdentity
  /** 只在终态且开启观测时记录相邻阶段耗时，不进入检查点。 */
  readonly markFinalStage?: (stage: `${string}_ms`) => void
  readonly expectedVersion: number
  readonly lease: Lease
  readonly checkpoint: RunCheckpoint<C>
  /** 本次状态变更沿用上一提交的不可变上下文，存储端可复用对应密文。 */
  readonly reuseCheckpointContext?: boolean
  /** 单个输出增量对应的累积展示正文起点，使用 JavaScript 字符串偏移。 */
  readonly displayTextOffset?: number
  /** 仅终态生成。存储端只保存事件中的枚举，事务成功后才可消费候选。 */
  readonly notification?: ReturnType<typeof import('../notifications/policy.js').decideRunNotification>
  readonly events: readonly RunEvent[]
  /**
   * null只保存Run checkpoint/outbox，不物化Canonical历史或summary baseline。
   * success同事务应用Canonical delta、usage及C中的pending compaction；
   * interruption仅中断delta，不前移summary水位；failed不写history/effects。
   */
  readonly history: {
    readonly outcome: 'success' | 'interruption' | 'silent'
    readonly context: C
    readonly text: string
  } | null
  /** 与新 checkpoint 同事务消费，禁止同一回答重放。 */
  readonly interactionReceipt: string | null
  /** 与父 checkpoint 同一事务消费的子 Run 交付。 */
  readonly subagentFinalIds?: readonly string[]
  readonly inboxMessageIds?: readonly string[]
  readonly steeredInputKeys?: readonly number[]
  readonly agentInboxWaiting?: boolean
  readonly subagentTerminalDelivery?: { parent: RunIdentity; outcome: import('../../subagent/contracts.js').DelegatedAgentOutcome }
  readonly subagentWaitChildId?: string | null
}
