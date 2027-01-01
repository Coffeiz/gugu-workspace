import type { ToolResult } from '../../models.js'
import { AgentRunError } from '../../models.js'
import { snapshotToolResult } from '../../context/history/canonical-history.js'
import { recordAgentObservation } from '../../observation.js'
import { terminalRunStates } from '../lifecycle/transition.js'
import type { ActiveRound, RoundStep } from './round.js'
import { dispatchRoundTools } from './tool-dispatch.js'

export async function* runToolRound<C>(scope: ActiveRound<C>): RoundStep {
  const { identity, ports, controller, commit, checkCancellation, hydrateResult, cacheResult, executeTool, applyTool, activateNextInteraction, finish } = scope
  const { logRun, observedAt } = scope.observation
  if (scope.state.replayCall) {
    const call = scope.state.replayCall
    await checkCancellation()
    let result: ToolResult
    if (scope.state.replayResultReady) {
      const stored = scope.state.toolResults.find((item) => item.callId === call.id)?.result
      if (!stored) {
        logRun(identity, 'error', 'agent.interaction.result_missing', scope.state.round)
        throw new AgentRunError('invalid_state', '确认工具回执缺失')
      }
      result = await hydrateResult(call, stored)
    }
    else if (scope.state.inflightCall) {
      result = await ports.tools.reconcile(call, { ...identity, roundId: `${identity.runId}:${scope.state.round}` })
      await cacheResult(call, result, 'replay')
    }
    else {
      yield (await commit({ inflightCall: call }, 'tool_call', { toolCallId: call.id, name: call.name, status: 'running' }))!
      await checkCancellation()
      try {
        result = await executeTool(call, scope.state.resolution)
      }
      catch (error) {
        if (controller.signal.aborted || (error instanceof AgentRunError && error.code === 'cancelled'))
          throw error
        logRun(identity, 'error', 'agent.interaction.confirm_replay_failed', scope.state.round)
        result = { kind: 'completed', value: { status: 'error', code: ports.presentError(error).code }, successful: false, mutated: false }
      }
      await cacheResult(call, result, 'replay')
    }
    const received = snapshotToolResult(result, call)
    yield await applyTool(call, received, false)
    if (terminalRunStates.has(scope.state.status))
      return 'stop'
    if (scope.state.pending)
      return 'stop'
    const next = await activateNextInteraction()
    if (next)
      yield next
    if (scope.state.pending)
      return 'stop'
    return 'continue'
  }
  if (!scope.state.toolsDispatched)
    yield* dispatchRoundTools(scope)
  if (scope.state.subagentWaitChildId || scope.state.agentInboxWaiting) return 'stop'
  while (scope.state.callIndex < scope.state.calls.length && !terminalRunStates.has(scope.state.status)) {
    const call = scope.state.calls[scope.state.callIndex]!
    const stored = scope.state.toolResults.find((item) => item.callId === call.id)?.result
    if (!stored) {
      if (!scope.state.toolsDispatched && scope.state.queuedInteractions.some(item =>
        item.kind === 'confirmation')) break
      throw new AgentRunError('invalid_state', '工具收据缺失')
    }
    yield await applyTool(call, await hydrateResult(call, stored))
  }
  if (terminalRunStates.has(scope.state.status))
    return 'stop'
  if (controller.signal.aborted)
    throw new AgentRunError('cancelled', '当前任务已取消')
  if (scope.state.replyChoice === 'silent') {
    yield await finish('completed', null, '', true)
    return 'stop'
  }
  if (scope.state.pending)
    return 'stop'
  const activated = await activateNextInteraction()
  if (activated)
    yield activated
  if (scope.state.pending)
    return 'stop'
  if (scope.state.callIndex >= scope.state.calls.length) {
    if (scope.state.calls.length > 0) {
      const transitionAt = observedAt()
      const nextRound = scope.state.round + 1
      logRun(identity, 'info', 'agent.run.continued', scope.state.round, {
        reason: 'tool_round', nextRound, toolCount: scope.state.calls.length,
      })
      recordAgentObservation(ports.observation, {
        identity, kind: 'state', name: 'Continue after tool round', at: transitionAt,
        startedAt: transitionAt, endedAt: transitionAt, durationMs: 0,
        spanId: `${identity.runId}:state:continue-after-tool-round:${scope.state.round}`,
        parentSpanId: identity.runId, status: 'success',
        input: { round: scope.state.round, tool_call_count: scope.state.calls.length },
        output: { next_round: nextRound },
        attributes: { reason: 'tool_round' },
      })
    }
    await commit({ phase: 'idle', calls: [], callIndex: 0, inflightCall: null, inflightCalls: [], parallelLimit: null, toolResults: [], toolsDispatched: false, parallelCallIds: [], serialCallIds: [], isolatedCallIds: [] })
    return 'continue'
  }
  return 'continue'
}
