import { waitDeadline, waitInput } from '../../tools/agents/wait.js'
import type { DispatchOutcome, RunEvent, ToolCall, ToolResult } from '../../models.js'
import { AgentRunError } from '../../models.js'
import { recordAgentObservation } from '../../observation.js'
import { terminalRunStates } from '../lifecycle/transition.js'
import type { ActiveRound } from './round.js'

export async function* dispatchRoundTools<C>(scope: ActiveRound<C>): AsyncGenerator<RunEvent> {
  const { identity, ports, controller, commit, cacheResult, stoppedResult, parallelBatch, steerPending, applyTool, checkCancellation, agentInboxReady, executeTool, dispatchedCalls, dispatchKey } = scope
  const { observedAt, observePhase, logRun } = scope.observation
  const known = (call: ToolCall) => scope.state.toolResults.some((item) => item.callId === call.id)
  for (const id of scope.state.isolatedCallIds) {
    const call = scope.state.calls.find((item) => item.id === id)!
    if (!scope.state.displayTimeline.some((item) => item.kind === 'tool' && item.roundId === `${identity.runId}:${scope.state.round}` && item.toolCallId === id))
      yield (await commit({}, 'tool_call', { toolCallId: id, name: call.name, status: 'invalid' }))!
  }
  const parallel = scope.state.calls.filter((call) => scope.state.parallelCallIds.includes(call.id) && !known(call))
  const roundId = `${identity.runId}:${scope.state.round}`
  const toolStatuses = new Map(scope.state.displayTimeline.filter(item => item.kind === 'tool' && item.roundId === roundId)
    .map(item => [item.toolCallId, item.toolStatus]))
  const started = new Set(scope.state.inflightCalls.filter(call => toolStatuses.get(call.id) === 'running').map(call => call.id))
  // 旧 checkpoint 先登记整个批次，再逐个发布开始事件。仍排队的调用从未交给工具端口。
  for (const call of parallel.filter(call => started.has(call.id)))
    await cacheResult(call, await ports.tools.reconcile(call, { ...identity, roundId: `${identity.runId}:${scope.state.round}` }))
  const ready = parallel.filter(call => !started.has(call.id))
  if (ready.length) {
    if (scope.state.toolResults.some(item => item.result.kind === 'unknown')) {
      for (const call of ready) await cacheResult(call, stoppedResult(call, 'deferred'))
    } else {
      for (const call of ready) {
        if (!toolStatuses.has(call.id))
          yield (await commit({}, 'tool_call', { toolCallId: call.id, name: call.name, status: 'queued' }))!
      }
      const batchStartedAt = observedAt()
      let outcomes: readonly DispatchOutcome<ToolResult>[]
      try {
        outcomes = yield* parallelBatch(ready, scope.state.parallelLimit!)
        const counts = outcomes.reduce((summary, outcome) => {
          if (outcome.status === 'error') summary.failed++
          else if (outcome.status === 'cancelled') summary.cancelled++
          else if (outcome.status === 'deferred') summary.deferred++
          else if (outcome.value.kind === 'waiting') summary.waiting++
          else if (outcome.value.kind === 'unknown') summary.unknown++
          else if (!outcome.value.successful) summary.failed++
          else summary.succeeded++
          return summary
        }, { succeeded: 0, failed: 0, cancelled: 0, deferred: 0, waiting: 0, unknown: 0 })
        const batchElapsedMs = Math.max(0, observedAt() - batchStartedAt)
        observePhase(identity, 'Parallel tool batch', batchStartedAt, scope.state.round,
          counts.failed ? 'error' : counts.unknown ? 'unknown' : counts.cancelled ? 'cancelled' : 'success', {
          mode: 'parallel', calls: ready.length, isolatedInvalid: scope.state.isolatedCallIds.length,
          reason: 'same_round_batch', ...counts,
        })
        logRun(identity, counts.failed || counts.unknown ? 'warn' : 'info', 'agent.tools.parallel_batch', scope.state.round, {
          mode: 'parallel', reason: 'same_round_batch', elapsedMs: batchElapsedMs,
          isolatedInvalid: scope.state.isolatedCallIds.length,
          calls: ready.length, succeeded: counts.succeeded, failed: counts.failed, cancelled: counts.cancelled,
          deferred: counts.deferred, waiting: counts.waiting, unknown: counts.unknown,
        })
      }
      catch (error) {
        observePhase(identity, 'Parallel tool batch', batchStartedAt, scope.state.round,
          error instanceof AgentRunError && error.code === 'cancelled' ? 'cancelled' : 'error', { calls: ready.length })
        throw error
      }
      for (let index = 0;index < ready.length;index++) {
        const call = ready[index]!
        const outcome = outcomes[index]!
        if (outcome.status === 'error') {
          const code = ports.presentError(outcome.error).code
          logRun(identity, 'warn', 'agent.tools.dispatch_failed', scope.state.round, {
            errorCode: code === 'upstream_failed' ? 'upstream_failed' : 'tool_failed',
          })
          recordAgentObservation(ports.observation, {
            identity, kind: 'tool', name: call.name, at: observedAt(), round: scope.state.round,
            spanId: `${identity.runId}:round:${scope.state.round}:tool:${call.id}:dispatch-error`,
            parentSpanId: `${identity.runId}:round:${scope.state.round}:tool:${call.id}`, status: 'error',
            attributes: { toolCallId: call.id, errorCode: code },
          })
        }
        const result: ToolResult = outcome.status === 'completed' ? outcome.value
          : outcome.status === 'error' ? { kind: 'completed', value: { error: ports.presentError(outcome.error).code }, successful: false, mutated: false }
            : stoppedResult(call, outcome.status)
        await cacheResult(call, result)
      }
    }
  }
  const inline = scope.state.parallelCallIds.length === 0 && scope.state.toolResults.length === 0
  let serialWaiting = scope.state.toolResults.some((item) => item.result.kind === 'unknown')
  const serialCallIds = [...scope.state.serialCallIds]
  const serialRound = scope.state.round
  const hasParallelCalls = scope.state.parallelCallIds.length > 0
  const serialBatchStartedAt = serialCallIds.length > 1 ? observedAt() : null
  try {
    for (const id of serialCallIds) {
      const call = scope.state.calls.find((item) => item.id === id)!
      const previous = scope.state.toolResults.find((item) => item.callId === id)?.result
      if (previous) {
        if (previous.kind === 'waiting' && previous.interaction.kind === 'confirmation') return
        serialWaiting ||= previous.kind === 'waiting' || previous.kind === 'unknown'
        continue
      }
      if (!scope.state.inflightCall && await steerPending()) {
        const cached = await cacheResult(call, stoppedResult(call, 'deferred'))
        if (inline) yield await applyTool(call, cached)
        continue
      }
      const input = call.input
      const wait = scope.state.acceptsSubagentFinals && call.name === 'agent_wait' && !call.parseError
        ? waitInput.safeParse(input) : null
      if (wait?.success && !serialWaiting && (!ports.store.readBackgroundWaitTarget || scope.state.subagentWaitDeadline != null) && !controller.signal.aborted && !scope.state.inflightCall
        && await ports.store.isSubagentPending?.(identity, wait.data.childId, wait.data.runId)) {
        await checkCancellation()
        const { childId, timeout } = wait.data
        if (scope.state.subagentWaitDeadline != null && scope.state.subagentWaitDeadline <= Date.parse(ports.clock.now())) {
          // 恢复时可能还有本轮其他工具的收据，超时结果也必须按原调用顺序消费。
          const cached = await cacheResult(call, { kind: 'completed', successful: true, mutated: false,
            value: { childId, status: 'running', timedOut: true } }, 'subagent_timeout')
          if (inline) yield await applyTool(call, cached)
          continue
        }
        yield (await commit({ status: 'waiting', subagentWaitChildId: childId,
          subagentWaitDeadline: waitDeadline(Date.parse(ports.clock.now()), timeout) },
          'tool_call', { toolCallId: id, name: call.name, status: 'running' }))!
        return
      }
      if ((scope.state.acceptsSubagentFinals || ports.acceptsAgentInbox) && call.name === 'agent_wait' && !call.parseError
        && input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).length === 0
        && !serialWaiting && !controller.signal.aborted && !scope.state.inflightCall
        && ports.store.readAgentInbox
        && (await ports.store.hasPendingShell?.(identity)
          ? !ports.store.readBackgroundWaitTarget
          : await ports.store.hasPendingSubagents?.(identity, scope.state.backgroundSubagentIds))
        && !await agentInboxReady()) {
        await checkCancellation()
        // 等待意图与可见的工具开始事件一同落盘。此时尚未进入工具端口，不能登记 inflightCall。
        yield (await commit({ status: 'waiting', agentInboxWaiting: true },
          'tool_call', { toolCallId: id, name: call.name, status: 'running' }))!
        return
      }
      let result: ToolResult
      if (serialWaiting || controller.signal.aborted)
        result = stoppedResult(call, 'deferred')
      else if (scope.state.inflightCall?.id === call.id)
        result = await ports.tools.reconcile(call, { ...identity, roundId: `${identity.runId}:${scope.state.round}` })
      else {
        if (call.name === 'agent_wait' && toolStatuses.get(id) === 'running')
          await commit({ inflightCall: call })
        else
          yield (await commit({ inflightCall: call }, 'tool_call', { toolCallId: call.id, name: call.name, status: 'running' }))!
        try {
          await checkCancellation()
          result = await executeTool(call, null)
        }
        catch (error) {
          if (controller.signal.aborted || (error instanceof AgentRunError && error.code === 'cancelled')) {
            controller.abort()
            result = stoppedResult(call, dispatchedCalls.has(dispatchKey(call)) ? 'cancelled' : 'deferred')
          }
          else
            result = { kind: 'completed', value: { error: ports.presentError(error).code }, successful: false, mutated: false }
        }
      }
      const cached = await cacheResult(call, result)
      serialWaiting ||= cached.kind === 'waiting' || cached.kind === 'unknown'
      if (inline) {
        yield await applyTool(call, cached)
        if (terminalRunStates.has(scope.state.status))
          return
      }
      // 确认门工具保持串行：当前确认重投完成后再派发剩余调用，避免同轮其余工具被标成 deferred。
      if (cached.kind === 'waiting' && cached.interaction.kind === 'confirmation') return
    }
  }
  finally {
    if (serialBatchStartedAt !== null) {
      const elapsedMs = Math.max(0, observedAt() - serialBatchStartedAt)
      const currentState = scope.state
      const results = currentState?.toolResults.filter(item => serialCallIds.includes(item.callId)) ?? []
      const counts = results.reduce((summary, item) => {
        const kind = item.result.kind
        if (kind === 'waiting') summary.waiting++
        else if (kind === 'unknown') summary.unknown++
        else if (kind === 'completed') item.result.successful ? summary.succeeded++ : summary.failed++
        else if (kind === 'cancelled') summary.cancelled++
        else if (kind === 'deferred') summary.deferred++
        else summary.failed++
        return summary
      }, { succeeded: 0, failed: 0, cancelled: 0, deferred: 0, waiting: 0, unknown: 0 })
      const status = counts.failed ? 'error' : counts.unknown ? 'unknown' : counts.cancelled ? 'cancelled' : 'success'
      const reason = hasParallelCalls ? 'mixed_batch' : 'parallel_disabled'
      observePhase(identity, 'Serial tool batch', serialBatchStartedAt, serialRound, status, {
        mode: 'serial', calls: serialCallIds.length, reason, elapsedMs, ...counts,
      })
      logRun(identity, counts.failed || counts.unknown ? 'warn' : 'info', 'agent.tools.serial_batch', serialRound, {
        mode: 'serial', reason, elapsedMs, calls: serialCallIds.length, ...counts,
      })
    }
  }
  await commit({ toolsDispatched: true })
}
