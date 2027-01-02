import { ProviderError, providerFailureFields } from '@gugu/model-gateway/providers/errors'
import type { InteractionResolution, Lease, ReplyChoice, RunCheckpoint, RunEvent, AgentRunner, RunIdentity, ToolCall } from '../../models.js'
import { AgentRunError, isEarlyExit, RunStoreRejected, ToolResultCheckpointUnavailable } from '../../models.js'
import { cacheResultForRun, encodeResultForRun, hydrateResultForRun } from '../../context/history/attachment-refs.js'
import { activateNextInteractionForRun, closeInteractionsForRun, completeResolutionClosureForRun, resumeWaitingRun } from '../../interactions/coordinator.js'
import type { AgentRunnerPorts, RunCoordination } from '../../ports.js'
import { recordAgentObservation } from '../../observation.js'
import { cancellable, checkCancellationForRun, requestRunCancellation, stoppedResultForRun } from '../lifecycle/cancellation.js'
import { closeToolsForRun, finishForRun } from '../lifecycle/finalization.js'
import { assertRunIdentity, emptyRunUsage, initialReplyState, readRunCheckpoint, runIdentityKey, terminalRunStates } from '../lifecycle/transition.js'
import { parallelBatchForRun, publishRunEvent, replayRunEvents } from './streaming.js'
import { createRunnerObservation } from '../observation/lifecycle.js'
import { bindToolExecution } from './tool-execution.js'
import { createRunCommit } from '../persistence/commit.js'
import { type ExecutionScope, hasActiveRound } from './round.js'
import { applyToolForRun } from './tool-apply.js'
import { runToolRound } from './tool-round.js'
import { decideRound } from './reply-decision.js'
import { prepareRound } from './prepare-round.js'
import { runProviderRound } from './provider-round.js'

/**
 * 可移植 Run 编排。DB/Redis、Provider wire、交互授权与调度均由显式端口注入。
 * 每次 yield 前都已提交 checkpoint/outbox；调用方停止消费自然形成背压。
 */
export function createAgentRunner<C>(ports: AgentRunnerPorts<C>): AgentRunner<C> {
  const active = new Map<string, AbortController>()
  const activeSessions = new Set<string>()
  const read = (identity: RunIdentity) => readRunCheckpoint(ports, identity)
  const publish = (event: RunEvent, signal?: AbortSignal) => publishRunEvent(ports, event, signal)
  const replay = (identity: RunIdentity, options?: { readonly signal?: AbortSignal }) => replayRunEvents(ports, read, identity, options)
  const observation = createRunnerObservation(ports)
  const { observedAt, observePhase, logRun, observeEvent } = observation
  async function* drive(identity: RunIdentity, fresh: boolean, resolution?: InteractionResolution, scheduled = false, anchorMessageId: string | null = null, goalMode = false, initialReplyChoice: ReplyChoice = 'disabled', persistentUntil?: number): AsyncGenerator<RunEvent, RunCheckpoint<C>> {
    assertRunIdentity(identity)
    if (anchorMessageId !== null && !/^\d+$/.test(anchorMessageId))
      throw new AgentRunError('invalid_state', '消息顺序锚点无效')
    identity = Object.freeze({ ...identity })
    const identityKey = runIdentityKey(identity)
    const sessionKey = JSON.stringify([identity.ownerId, identity.sessionId])
    if (active.has(identityKey) || activeSessions.has(sessionKey))
      throw new AgentRunError('conflict', '该会话正在执行')
    const controller = new AbortController()
    active.set(identityKey, controller)
    activeSessions.add(sessionKey)
    let lease: Lease | null = null
    let unsubscribe: (() => void) | undefined
    let state: RunCheckpoint<C> | undefined
    let finalized = false
    let persistenceUncertain = false
    let lastProviderFailure: unknown
    function reportProviderFailure(error: unknown, contextOverflow: boolean) {
      if (!state) return
      lastProviderFailure = error
      const errorCode = ports.presentError(error).code
      const safeCode = /^[a-z][a-z0-9_.-]{0,63}$/i.test(errorCode) ? errorCode : 'provider_error'
      const diagnostic = providerFailureFields(error)
      const cancelled = diagnostic.providerErrorCode === 'cancelled'
      const roundSpanId = `${identity.runId}:round:${state.round}`
      recordAgentObservation(ports.observation, {
        identity, kind: 'provider', name: 'complete', at: observedAt(), round: state.round,
        spanId: `${roundSpanId}:provider`, parentSpanId: roundSpanId,
        status: cancelled ? 'cancelled' : 'error',
        attributes: { error_code: safeCode, context_overflow: contextOverflow, ...diagnostic },
      })
      logRun(identity, contextOverflow || cancelled ? 'warn' : 'error', 'agent.provider.error', state.round,
        { errorCode: safeCode, contextOverflow, ...diagnostic })
    }

    const dispatchedCalls = new Set<string>()
    const uncertainExecutions = new Set<string>()
    const dispatchKey = (call: ToolCall) => `${state?.round ?? 0}:${call.id}`
    const commit = createRunCommit(ports, identity, controller, observation, publish,
      () => ({ state, lease }), next => { state = next }, () => { persistenceUncertain = true })
    const deadlineReached = () => state?.persistentUntil !== undefined && Date.now() >= state.persistentUntil
    // 此交互由运行器创建，不能根据模型输出的工具名称或参数推断续期授权。
    async function pausePersistent(context: C) {
      await checkCancellation()
      const id = 'goal-deadline-' + state!.round
      const toolCall = { id, name: 'ask_user', input: {
        kind: 'choice', title: '持续推理已暂停', body: '已到达推理时限。续期最多 24 小时，可能产生模型费用。',
        options: [{ id: 'renew', label: '续期并继续' }, { id: 'standard', label: '改用常规模式' }, { id: 'cancel', label: '取消目标' }],
      } }
      const pending = await ports.interactions.activate(identity, { id, kind: 'question', toolCall }, controller.signal)
      return (await commit({ context, phase: 'idle', pending, persistentPrompt: true, status: 'waiting',
        persistentUntil: Math.min(Date.now(), state!.persistentUntil!), calls: [], callIndex: 0,
        toolsDispatched: false, serialCallIds: [], parallelCallIds: [], isolatedCallIds: [], toolResults: [] },
        'interaction_required', { interactionId: pending.id, kind: pending.kind, toolCallId: id, name: toolCall.name, expired: true }))!
    }
    const canSteer = () => Boolean(state && !state.persistentUntil && ports.context.appendSteeredInput && ports.store.readSteeredInput
      && (state.maxRounds === null || state.round < state.maxRounds))
    const steerPending = async () => canSteer() && Boolean((await ports.store.readSteeredInput!(identity)).length)
    const executeTool = bindToolExecution(ports, identity, controller.signal, {
      readState: () => state!, dispatchKey, dispatchedCalls, uncertainExecutions, observation,
      assertCurrentRun: async () => {
        if (!lease) throw new AgentRunError('invalid_state', '运行尚未建立')
        await ports.leases.assert(identity, lease)
      },
      steerPending,
      skipBeforeDispatch: async call => deadlineReached() || await steerPending() ? stoppedResult(call, 'deferred') : null,
    })
    async function rejectPendingOverflow() {
      if (!state?.overflowRecoveryPending)
        return null
      return commit({ overflowRecoveryPending: false }, 'compaction', { phase: 'completed', reason: 'provider_retry_failed', applied: false })
    }
    const applyTool = (...args: Parameters<RunCoordination<C>['applyTool']>) => applyToolForRun(scope, ...args)
    async function agentInboxReady() {
      return Boolean((await ports.store.readAgentInbox?.(identity))?.length
        || (await ports.store.readSubagentFinals?.(identity))?.length)
    }

    const checkCancellation = (...args: Parameters<RunCoordination<C>['checkCancellation']>) => checkCancellationForRun(scope, ...args)
    const finish = (...args: Parameters<RunCoordination<C>['finish']>) => finishForRun(scope, ...args)
    const activateNextInteraction = (...args: Parameters<RunCoordination<C>['activateNextInteraction']>) => activateNextInteractionForRun(scope, ...args)
    const closeInteractions = (...args: Parameters<RunCoordination<C>['closeInteractions']>) => closeInteractionsForRun(scope, ...args)
    const completeResolutionClosure = (...args: Parameters<RunCoordination<C>['completeResolutionClosure']>) => completeResolutionClosureForRun(scope, ...args)
    const parallelBatch = (...args: Parameters<RunCoordination<C>['parallelBatch']>) => parallelBatchForRun(scope, ...args)
    const encodeResult = (...args: Parameters<RunCoordination<C>['encodeResult']>) => encodeResultForRun(scope, ...args)
    const hydrateResult = (...args: Parameters<RunCoordination<C>['hydrateResult']>) => hydrateResultForRun(scope, ...args)
    const cacheResult = (...args: Parameters<RunCoordination<C>['cacheResult']>) => cacheResultForRun(scope, ...args)
    const stoppedResult = (...args: Parameters<RunCoordination<C>['stoppedResult']>) => stoppedResultForRun(scope, ...args)
    const closeTools = (...args: Parameters<RunCoordination<C>['closeTools']>) => closeToolsForRun(scope, ...args)
    const scope: ExecutionScope<C> = {
      observation, agentInboxReady, steerPending, canSteer, pausePersistent, rejectPendingOverflow, reportProviderFailure,
      providerRecovery: !fresh,
      ports, identity, controller,
      get state() { return state },
      set state(value) { state = value },
      get lease() { return lease },
      set lease(value) { lease = value },
      get finalized() { return finalized },
      set finalized(value) { finalized = value },
      get persistenceUncertain() { return persistenceUncertain },
      set persistenceUncertain(value) { persistenceUncertain = value },
      dispatchedCalls, uncertainExecutions, dispatchKey,
      commit, checkCancellation, finish, executeTool, applyTool,
      activateNextInteraction, closeInteractions, completeResolutionClosure,
      parallelBatch, encodeResult, hydrateResult, cacheResult, stoppedResult, closeTools,
    }
    try {
      lease = await ports.leases.acquire(identity)
      if (!lease)
        throw new AgentRunError('conflict', '该运行正在执行')
      unsubscribe = await ports.cancellation.subscribe(identity, () => controller.abort())
      if (fresh) {
        if (await ports.store.read(identity))
          throw new AgentRunError('conflict', '运行已存在')
        state = {
          identity, version: 0, sequence: 1, status: 'preparing', phase: 'prepare', round: 0,
          context: null, text: '', roundTexts: [], displayTimeline: [], anchorMessageId, usage: emptyRunUsage, totalUsage: emptyRunUsage, usageAppliedRound: -1, providerCursor: null, sanitizerCheckpoint: { kind: 'clean' }, mutated: false, unpersistedToolResult: null, files: [], providerRounds: [], calls: [], callIndex: 0,
          inflightCall: null, inflightCalls: [], parallelLimit: null, pending: null, queuedInteractions: [], replayCall: null, replayResultReady: false, toolResults: [], toolsDispatched: false, parallelCallIds: [], serialCallIds: [], isolatedCallIds: [], resolution: null, resolutionClosure: null, emptyRetries: 0, replyState: initialReplyState, overflowRetries: 0, overflowRecoveryPending: false,
          maxRounds: ports.maxRounds ?? (scheduled ? 100 : null), goalMode, ...(goalMode && !scheduled && persistentUntil !== undefined ? { persistentUntil } : {}), replyChoice: initialReplyChoice, roundRequiresTools: false, completedToolCount: 0, remoteStatusUnknown: false, errorCode: null, earlyExitReason: null,
        }
        const event: RunEvent = { id: `${identity.runId}:1`, identity, sequence: 1, round: 0, type: 'run_started', payload: {} }
        try {
          await ports.store.create(state, lease, [event])
        }
        catch (error) {
          if (error instanceof RunStoreRejected) {
            controller.abort()
            throw error
          }
          persistenceUncertain = true
          throw new AgentRunError('persistence_unknown', '运行创建结果未知，请重新查询状态', { cause: error })
        }
        observeEvent(event)
        await publish(event, controller.signal)
        yield event!
      }
      else {
        state = await read(identity)
        for await (const event of replay(identity, { signal: controller.signal }))
          yield event!
        if (terminalRunStates.has(state.status)) {
          finalized = true
          return state
        }
        if (state.resolutionClosure) {
          yield* completeResolutionClosure()
          return state
        }
        if (state.status === 'waiting' && state.persistentPrompt) {
          await checkCancellation()
          if (!resolution) return state
          if (!state.pending || state.pending.id !== resolution.interactionId || !resolution.receiptId)
            throw new AgentRunError('conflict', '时限确认已失效')
          const answer = resolution.value
          const choice = resolution.status === 'answered' && answer && typeof answer === 'object' && 'option_id' in answer
            ? answer.option_id : 'cancel'
          const renew = choice === 'renew'
          yield (await commit({ status: 'running', pending: null, persistentPrompt: false,
            persistentUntil: renew ? Date.now() + 86_400_000 : undefined,
            persistentRenewal: renew ? resolution.receiptId : undefined, persistentStandard: choice === 'standard' },
            'interaction_resolved', { interactionId: resolution.interactionId, status: resolution.status }, null, resolution.receiptId))!
          if (!renew && choice !== 'standard') {
            yield await finish('cancelled', null, '')
            return state
          }
          yield (await commit({}, 'run_resumed'))!
        } else if (state.status === 'waiting' && state.agentInboxWaiting) {
          await checkCancellation()
          if (resolution || !ports.store.readAgentInbox)
            throw new AgentRunError('conflict', '收件箱等待状态不匹配')
          if (state.phase === 'decision') {
            // 子任务已结束时，即使回执已被同会话后续运行读走，也要继续收尾。
            if (await ports.store.hasPendingSubagents?.(identity, state.backgroundSubagentIds)) return state
          } else if (!await agentInboxReady()) return state
          yield (await commit({ status: 'running', agentInboxWaiting: false }, 'run_resumed'))!
        } else if (state.status === 'waiting' && state.subagentWaitChildId) {
          await checkCancellation()
          if (resolution || !ports.store.isSubagentPending)
            throw new AgentRunError('conflict', '子任务等待状态不匹配')
          if ((state.subagentWaitDeadline == null || state.subagentWaitDeadline > Date.parse(ports.clock.now()))
            && await ports.store.isSubagentPending(identity, state.subagentWaitChildId)) return state
          yield (await commit({ status: 'running', subagentWaitChildId: null }, 'run_resumed'))!
        } else {
          if (state.status === 'waiting') { const stopped = yield* resumeWaitingRun(scope, resolution); if (stopped) return state }
          yield (await commit({}, 'run_resumed'))!
        }
      }
      while (!terminalRunStates.has(state.status) && state.status !== 'waiting') {
        if (deadlineReached() && state.phase !== 'decision' && !(state.phase === 'tools' && state.toolsDispatched)) {
          await checkCancellation()
          if (state.context && state.phase === 'idle' && state.round > 0) yield await pausePersistent(state.context)
          else yield await finish('failed', 'provider_incomplete', '持续推理已到期，已停止派发新的工具和请求。')
          return state
        }
        if (state.phase === 'decision' && !state.persistentUntil
          && ports.context.appendSteeredInput && ports.store.readSteeredInput
          && (state.maxRounds === null || state.round < state.maxRounds)) {
          const input = await ports.store.readSteeredInput(identity)
          if (input.length) {
            await commit({ phase: 'idle' })
            continue
          }
        }
        const roundStarted = state.phase === 'idle' && ports.observation ? observedAt() : undefined
        if (state.phase === 'tools') {
          try {
            await checkCancellation()
          }
          catch (error) {
            if (!(error instanceof AgentRunError && error.code === 'cancelled'))
              throw error
          }
        }
        else
          await checkCancellation()
        if (state.phase === 'prepare') {
          const prepareStartedAt = observedAt()
          let context: Awaited<ReturnType<typeof ports.context.prepare>>
          try {
            context = await cancellable(ports.context.prepare(identity, controller.signal), controller.signal)
            observePhase(identity, 'Agent context prepared', prepareStartedAt, state.round, 'success', {
              earlyExit: isEarlyExit(context),
            })
          }
          catch (error) {
            observePhase(identity, 'Agent context prepared', prepareStartedAt, state.round,
              error instanceof AgentRunError && error.code === 'cancelled' ? 'cancelled' : 'error')
            throw error
          }
          if (isEarlyExit(context)) {
            await commit({ earlyExitReason: context.reason })
            const code = context.response.errored ? context.response.errorCode && /^[a-z][a-z0-9_.-]{0,63}$/i.test(context.response.errorCode) ? context.response.errorCode : 'provider_error' : null
            yield await finish(context.response.errored ? 'failed' : 'completed', code, ports.sanitizeText(context.response.text))
            return state
          }
          const capabilities = (context as { capabilities?: { toolNames?: readonly string[] } | null } | null)?.capabilities
          const commitStartedAt = observedAt()
          await commit({ context, status: 'running', phase: 'idle',
            ...(ports.store.readSubagentFinals && capabilities?.toolNames?.includes('agent_wait') ? { acceptsSubagentFinals: true } : {}),
          })
          observePhase(identity, 'Agent initial context committed', commitStartedAt, state.round, 'success')
          continue
        }
        if (!hasActiveRound(scope))
          throw new AgentRunError('invalid_state', '运行上下文缺失')
        if (state.phase === 'tools') {
          if ((yield* runToolRound(scope)) === 'stop') return state
          continue
        }
        if (state.phase === 'decision') {
          if ((yield* decideRound(scope)) === 'stop') return state
          continue
        }
        if (state.phase === 'idle' && (yield* prepareRound(scope, roundStarted)) === 'stop') return state
        if ((yield* runProviderRound(scope)) === 'stop') return state
      }
      return state
    }
    catch (error) {
      if (!state || persistenceUncertain || finalized) {
        if (error instanceof AgentRunError)
          throw error
        throw new AgentRunError('invalid_state', ports.sanitizeText(ports.presentError(error).text))
      }
      if (error instanceof AgentRunError && ['conflict', 'not_found', 'lease_lost', 'persistence_unknown'].includes(error.code))
        throw error
      if (error instanceof ToolResultCheckpointUnavailable) {
        await commit({ unpersistedToolResult: error.observed, mutated: state.mutated || error.observed.mutated })
        yield await finish('unknown', 'tool_receipt_not_persisted', '工具执行回执未能安全保存，执行结果需要重新核对，请勿重复操作。')
        return state
      }
      if (state.phase === 'provider' && error instanceof ProviderError && error !== lastProviderFailure)
        reportProviderFailure(error, error.code === 'context_overflow')
      const rejected = await rejectPendingOverflow()
      if (rejected)
        yield rejected
      if (controller.signal.aborted || (error instanceof AgentRunError && error.code === 'cancelled')) {
        for await (const event of closeInteractions('cancelled'))
          yield event!
        for await (const event of closeTools('cancelled', 'deferred'))
          yield event!
        yield await finish('cancelled', null, '')
      }
      else {
        try { ports.diagnose('run_failed', { identity, phase: state.phase, error }) }
        catch { /* 诊断失败不得掩盖运行终态。 */ }
        const presented = ports.presentError(error)
        yield await finish('failed', presented.code, ports.sanitizeText(presented.text))
      }
      return state
    }
    finally {
      controller.abort()
      active.delete(identityKey)
      activeSessions.delete(sessionKey)
      try {
        unsubscribe?.()
      }
      catch {
        ports.diagnose('unsubscribe_failed')
      }
      if (ports.context.release) {
        try {
          await ports.context.release(identity)
        }
        catch {
          ports.diagnose('context_release_failed')
        }
      }
      if (lease) {
        try {
          await ports.leases.release(identity, lease)
        }
        catch {
          ports.diagnose('release_failed')
        }
      }
    }
  }
  return {
    start: (identity, options) => drive(identity, true, undefined, options?.scheduled ?? false, options?.anchorMessageId ?? null, options?.goalMode ?? false, options?.replyChoice ?? 'disabled', options?.persistentUntil),
    resume: (identity, resolution) => drive(identity, false, resolution),
    cancel: (identity: RunIdentity) => requestRunCancellation(ports, active, read, identity),
    replay,
  }
}
