import type { RunCheckpoint, RunIdentity } from '../../models.js'
import type { SubagentDeliveryStatus } from '../ports.js'
import type { SubagentDialect } from './common.js'
import type { ExternalWaitReader } from './peer-wait.js'

/** 与父 Run 终态同事务登记的等待项；形状即检查点里的 backgroundWaits 元素。 */
export type BackgroundWait = NonNullable<RunCheckpoint<unknown>['backgroundWaits']>[number]

/** 等待回执观察到的子交付状态。 */
export type BackgroundWaitChildStatus = SubagentDeliveryStatus

/** 唤醒入箱的回执：子任务等待或跨会话等待。 */
export type BackgroundWaitWake =
  | { identity: RunIdentity; toolCallId: string; peer: Record<string, unknown> }
  | {
    readonly identity: RunIdentity
    readonly toolCallId: string
    readonly childId: string
    readonly runId?: string
    readonly status: BackgroundWaitChildStatus
    readonly timedOut: boolean
  }

/** 唤醒入队回调：与等待领取同事务，实现不得另开事务。 */
export type BackgroundWaitEnqueue<TTx = unknown> = (tx: TTx, wake: BackgroundWaitWake) => Promise<void>

/** 可加入外层事务：tx 由调用方持有，实现不得自行开启事务。 */
export interface SubagentBackgroundWaitTransactionalPort<TTx = unknown> {
  registerBackgroundWait(tx: TTx, parent: RunIdentity, wait: BackgroundWait): Promise<void>
  claimBackgroundWait(tx: TTx, parent: RunIdentity, toolCallId: string, nowMs: number): Promise<{ child_id: string; child_run_id: string; status: BackgroundWaitChildStatus; resolution: 'completed' | 'timeout' } | null>
}

/** 等待读取端口。方言语义（engine）必须显式传入，不得依赖实现默认值。 */
export interface SubagentBackgroundWaitReadPort<TDb = unknown> {
  readReadyBackgroundWaits(db: TDb, ownerId: string | null, nowMs: number): Promise<readonly { identity: RunIdentity; toolCallId: string }[]>
  readNextBackgroundWaitDeadline(db: TDb, ownerId: string | null): Promise<number | null>
  readBackgroundWakeCandidates(db: TDb, ownerId: string | null, sessionId: string | undefined, engine: SubagentDialect): Promise<readonly { ownerId: string; sessionId: string; runId: string }[]>
}

/** 自持事务：实现自行开启事务边界，调用方不得传入外层事务。 */
export interface SubagentBackgroundWaitOwnTransactionPort<TDb = unknown, TTx = unknown> {
  dispatchBackgroundWait(db: TDb, entry: { identity: RunIdentity; toolCallId: string }, nowMs: number, enqueue: BackgroundWaitEnqueue<TTx>): Promise<boolean>
  flushBackgroundWaits(db: TDb, ownerId: string | null, nowMs: number, enqueue: BackgroundWaitEnqueue<TTx>, readExternal?: ExternalWaitReader): Promise<number>
}

/** 后台等待状态访问端口。 */
export interface SubagentBackgroundWaitPort<TTx = unknown, TDb = unknown>
  extends SubagentBackgroundWaitTransactionalPort<TTx>, SubagentBackgroundWaitReadPort<TDb>, SubagentBackgroundWaitOwnTransactionPort<TDb, TTx> {}
