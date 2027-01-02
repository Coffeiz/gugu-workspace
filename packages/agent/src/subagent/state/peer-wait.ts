import type { RunFailure } from '@gugu/model-gateway/run-failure'
import type { PeerWait, RunIdentity } from '../../models.js'

/** 跨会话等待观察的目标引用。 */
export type ExternalWaitRef = PeerWait['targets'][number]

/** 外部执行账本的核对结果。 */
export type ExternalWaitResult = string | { status: 'failed'; failure: RunFailure }

/** 外部执行账本由宿主按当前账号读取；不能在 Core 写事务内跨进程查询。 */
export type ExternalWaitReader = (ref: ExternalWaitRef, source: number, binding: string) => Promise<ExternalWaitResult | null>

/** 跨会话等待的唤醒回执。 */
export type PeerWaitWake = { identity: RunIdentity; toolCallId: string; peer: Record<string, unknown> }

/** 唤醒入队回调：与等待领取同事务，实现不得另开事务。 */
export type PeerWaitEnqueue<TTx = unknown> = (tx: TTx, entry: PeerWaitWake) => Promise<void>

/** 可加入外层事务：tx 由调用方持有，实现不得自行开启事务。 */
export interface SubagentPeerWaitTransactionalPort<TTx = unknown> {
  registerPeerWait(tx: TTx, identity: RunIdentity, wait: PeerWait): Promise<void>
}

/** 跨会话等待读取端口。 */
export interface SubagentPeerWaitReadPort<TDb = unknown> {
  expediteExternalWaits(db: TDb, ownerId: string, target: number): Promise<boolean>
}

/** 自持事务：实现自行开启事务边界，调用方不得传入外层事务。 */
export interface SubagentPeerWaitOwnTransactionPort<TDb = unknown, TTx = unknown> {
  flushPeerWaits(db: TDb, owner: string | null, now: number, enqueue: PeerWaitEnqueue<TTx>, readExternal?: ExternalWaitReader): Promise<number>
}

/** 跨会话等待状态访问端口。 */
export interface SubagentPeerWaitPort<TTx = unknown, TDb = unknown>
  extends SubagentPeerWaitTransactionalPort<TTx>, SubagentPeerWaitReadPort<TDb>, SubagentPeerWaitOwnTransactionPort<TDb, TTx> {}
