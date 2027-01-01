import type { AgentContent, AgentMessage, AgentRunEvent } from './ir.js'

export interface ExternalSessionRef {
  runnerId: string
  driverInstanceId: string
  nativeSessionId: string
}

export interface ExternalSession {
  ref: ExternalSessionRef
  title?: string
  updatedAt?: string
}

export interface AgentPage<T> {
  items: readonly T[]
  nextCursor?: string
}

export interface AgentPageOptions {
  cursor?: string
  limit?: number
}

export interface AgentTurn {
  nativeRunId?: string
  events: AsyncIterable<AgentRunEvent>
}

/** 可选方法同时声明能力。驱动只提供实际支持的操作。 */
export interface AgentDriver {
  probe(): Promise<{ instance: string; version: string }>
  respond(requestId: string, payload: import('./ui.js').Answer): void | Promise<void>
  reconcile(ref: ExternalSessionRef, nativeRunId: string): Promise<Resolution>
  close(): void
  discover?(workspace: string, options?: AgentPageOptions): Promise<AgentPage<ExternalSession>>
  create(
    workspace: string,
    initialInput?: readonly AgentContent[],
  ): Promise<{
    session: ExternalSession
    turn?: AgentTurn
  }>
  readMessages?(session: ExternalSessionRef, options?: AgentPageOptions): Promise<AgentPage<AgentMessage>>
  send(session: ExternalSessionRef, input: readonly AgentContent[], effort?: string): Promise<AgentTurn>
  resume?(session: ExternalSessionRef, workspace: string): Promise<void>
  cancel?(session: ExternalSessionRef, nativeRunId?: string): Promise<void>
  archive?(session: ExternalSessionRef): Promise<void>
}

export type Resolution = 'completed' | 'failed' | 'cancelled' | 'unknown'
