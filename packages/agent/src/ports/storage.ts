import type { AgentWorkerRunEvent } from '../protocol/index.js'

/** Agent 运行态存储纯端口：隔离 SQLite / PostgreSQL / Redis，由宿主注入实现。 */
export interface AgentCheckpointRecord {
  ownerId: string
  sessionId: string
  runId: string
  generation: number
  version: number
  lastSequence: number
  sealedState: string
  updatedAt: string
}

export interface AgentSessionSummaryRecord {
  ownerId: string
  sessionId: string
  title: string
  platform: string
  phase: 'idle' | 'running' | 'waiting_confirmation'
  updatedAt: string
}

export interface AgentStoragePort {
  /** 会话目录读取，严格按 ownerId 隔离。 */
  listSessions(
    ownerId: string,
    options: { platform?: string; query?: string; limit: number },
    signal?: AbortSignal,
  ): Promise<readonly AgentSessionSummaryRecord[]>

  /** 持久化一条 Run 事件并返回递增序号。 */
  appendEvent(
    event: Omit<AgentWorkerRunEvent, 'sequence' | 'eventId'>,
    signal?: AbortSignal,
  ): Promise<AgentWorkerRunEvent>

  /** 按游标补拉事件（用于断线重连与慢消费者恢复）。 */
  readEventsAfter(
    ownerId: string,
    runId: string,
    afterSequence: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<readonly AgentWorkerRunEvent[]>

  /** 读取最新检查点。 */
  readCheckpoint(
    ownerId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<AgentCheckpointRecord | null>

  /** CAS 写入检查点：同时校验 version 与 generation，拒绝旧代次覆盖。 */
  saveCheckpoint(
    record: AgentCheckpointRecord,
    expectedVersion: number,
    signal?: AbortSignal,
  ): Promise<{ saved: boolean; reason?: 'version_conflict' | 'stale_generation' }>
}
