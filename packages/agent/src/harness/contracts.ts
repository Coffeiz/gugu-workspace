import type { RunIdentity, RunStatus } from '../models.js'

/** 来源来自准入或恢复绑定，不由模型、标题或消息内容决定。 */
export type RunOrigin = 'chat' | 'im' | 'scheduler' | 'subagent' | 'agent_inbox' | 'unknown'
export type ReplyRoute = 'local' | 'owner' | 'remote'
export type DeliveryMode = 'live' | 'replay' | 'snapshot'
export type TerminalStatus = Extract<RunStatus, 'completed' | 'failed' | 'cancelled' | 'unknown'>

/** 终态的最小投影，不保存正文、模型调用参数或第二份状态。 */
export interface RunCompletion {
  readonly identity: RunIdentity
  readonly status: TerminalStatus
  readonly reply: 'visible' | 'silent' | 'none'
  readonly origin: RunOrigin
  readonly backgroundWait: boolean
  readonly providerRounds: number
  /** 本次执行耗时，不把进程重启或等待用户的时间算作模型耗时。 */
  readonly durationMs: number
}

export interface CommitReceipt {
  readonly completion: RunCompletion
  readonly eventId: string
  readonly version: number
  readonly committedAt: number
}
