import type { RunIdentity } from '../../models.js'
import type { TransferDeliveryPort, TransferFile } from '../../attachments/transfer.js'
import type { AgentInboxTarget, SubagentInboxMessage } from './common.js'
import type { BackgroundWaitWake } from './background-wait.js'

/** 可加入外层事务：tx 由调用方持有，实现不得自行开启事务。 */
export interface SubagentInboxTransactionalPort<TTx = unknown> {
  setInboxWait(tx: TTx, recipient: RunIdentity, waiting: boolean): Promise<void>
  consumeMessages(tx: TTx, recipient: RunIdentity, ids: readonly string[], checkpointVersion: number): Promise<boolean>
  enqueueSession(tx: TTx, sender: RunIdentity, recipient: RunIdentity, id: string, message: string, files?: TransferFile[]): Promise<number>
  enqueueReport(tx: TTx, sender: RunIdentity, recipient: RunIdentity, id: string, text: string, files?: TransferFile[]): Promise<void>
  enqueueShell(tx: TTx, identity: RunIdentity, task: { task_id: string; status: string; exit_code: number | null; termination_reason: string | null; elapsed_ms: number }): Promise<void>
  enqueueBackgroundWait(tx: TTx, wake: BackgroundWaitWake): Promise<void>
}

/** 自持事务：实现自行开启事务边界，调用方不得传入外层事务。 */
export interface SubagentInboxOwnTransactionPort {
  send(sender: RunIdentity, target: AgentInboxTarget, callId: string, message: string, replayOnly?: boolean, transfer?: TransferDeliveryPort, expectedRunId?: string): Promise<{ messageId: string; run_id?: string } | null>
}

/** 收件箱读取端口。 */
export interface SubagentInboxReadPort {
  pending(recipient: RunIdentity): Promise<readonly SubagentInboxMessage[]>
}

/** 父子会话收件箱状态访问端口。 */
export interface SubagentInboxStatePort<TTx = unknown>
  extends SubagentInboxTransactionalPort<TTx>, SubagentInboxOwnTransactionPort, SubagentInboxReadPort {}
