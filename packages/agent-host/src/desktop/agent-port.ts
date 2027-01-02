import type { RagQueryEmbeddingSettings } from '@gugu/agent/rag/query-embedding'
import type { DesktopAgentSource, DesktopGroupSender } from '@gugu/agent/sessions/ingress'
import type { AgentObservationPort } from '@gugu/agent/observation'
import type { DesktopAgentChatReference } from '@gugu/core/desktop'
import type { ProviderConfig } from '@gugu/model-gateway/providers/contracts'
import type { SqlDataRuntime } from '@gugu/core/host/worker-data'
import type { DesktopMemoryFiles } from '@gugu/core/memory/desktop-files'
import type { CoreError } from '@gugu/core/host/worker-contracts'

import type { ScheduledTaskExecutionPlan } from '@gugu/core/tasks/execution-read'

/** 平台 Agent 装配口；Core Worker 只依赖行为契约，不导入 Desktop 实现。 */
export interface DesktopAgentRuntimePort {
  runScheduledInstruction(task: ScheduledTaskExecutionPlan, isTrial: boolean, assertLease: () => Promise<void>):
    Promise<{ text: string; status: 'success' | 'failed' }>
  listBuiltinTools(): Promise<Array<{ name: string; description: string; enabled: boolean }>>
  inbox?(input: Record<string,unknown>, signal: AbortSignal): Promise<unknown>
  backgroundTask?(sessionId: number, query: unknown): Promise<unknown>
  subagentSnapshot(sessionId: number, runId: string, childId: string): Promise<unknown>
  reconcileInterruptedRuns(): Promise<void>
  resumeReflections(): void
  invalidateEmbedding(): void
  memoryHistory?(fields: Record<string, unknown>): Promise<unknown>
  start(sessionId: number, text: string, clientId: string, config: ProviderConfig,
    embedding?: RagQueryEmbeddingSettings, interactive?: boolean, modelId?: string,
    attachments?: string[], references?: DesktopAgentChatReference[], queueClaim?: { key: number; token: string },
    locale?: string, groupSender?: DesktopGroupSender, resumePassiveMessage?: boolean, quotedText?: string, agentSource?: DesktopAgentSource, confirmedPersistentGoal?: boolean): Promise<unknown>
  runModel(sessionId: number, runId: string): Promise<string | null | undefined>
  respond(sessionId: number, runId: string, promptId: number, eventId: string,
    reply: { token: string; selectedOptionIds?: string[]; customAnswer?: string } | { text: string; questionIndex?: number } | { secrets: Record<string, string> | null } | null,
    config: ProviderConfig, embedding?: RagQueryEmbeddingSettings): Promise<unknown>
  notifyCancel(sessionId: number, runId: string): Promise<void>
  hasExecutingTasks?(): boolean
  close(): Promise<void>
}

export interface DesktopAgentRuntimeModule {
  DesktopAgentCoreError: typeof CoreError
  createDesktopAgentRuns(core: SqlDataRuntime, databasePath: string, ownerId: string,
    notify: (sessionId: number, runId: string) => void,
    hostRequest: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>,
    memoryFiles?: DesktopMemoryFiles, observation?: AgentObservationPort,
    promptDirectory?: string): DesktopAgentRuntimePort
}
