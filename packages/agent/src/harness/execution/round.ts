import type { RunCheckpoint, RunEvent } from '../../models.js'
import type { RunCoordination, RunStore } from '../../ports.js'
import type { createRunnerObservation } from '../observation/lifecycle.js'

/** 只在单次驱动期间存活。检查点随每次提交推进，不缓存旧副本。 */
export interface ExecutionScope<C> extends RunCoordination<C> {
  readonly observation: ReturnType<typeof createRunnerObservation<C>>
  agentInboxReady(): Promise<boolean>
  steerPending(): Promise<boolean>
  canSteer(): boolean
  pausePersistent(context: C): Promise<RunEvent>
  rejectPendingOverflow(): Promise<RunEvent | null>
  reportProviderFailure(error: unknown, contextOverflow: boolean): void
  providerRecovery: boolean
  queuedInbox?: Awaited<ReturnType<NonNullable<RunStore<C>['readAgentInbox']>>>
  queuedFinals?: Awaited<ReturnType<NonNullable<RunStore<C>['readSubagentFinals']>>>
}

export type ActiveRound<C> = ExecutionScope<C> & { state: RunCheckpoint<C> & { context: C } }

export function hasActiveRound<C>(scope: ExecutionScope<C>): scope is ActiveRound<C> {
  return !!scope.state && scope.state.context !== null
}

export type RoundStep = AsyncGenerator<RunEvent, 'stop' | 'continue'>
