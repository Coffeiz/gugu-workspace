import { projectAgentResult, collaborationEventName } from '../../tools/agents/directory.js'
import { repeatedInputHint, repeatedSearchHint } from '../../tools/input-errors.js'
import { waitDeadline, waitInput } from '../../tools/agents/wait.js'
import type { RunCheckpoint, RunEvent, ToolCall, ToolResult } from '../../models.js'
import { AgentRunError, ToolResultCheckpointUnavailable } from '../../models.js'
import { normalizePersistentArtifact } from '../../context/history/attachment-refs.js'
import { snapshotInteraction } from '../../context/history/canonical-history.js'
import { recordAgentObservation } from '../../observation.js'
import { toolReplyProgress } from '../lifecycle/transition.js'
import { skillInjectionMetadata } from '../observation/lifecycle.js'
import { projectPersistentToolResult } from './tool-projection.js'
import { artifactFiles } from '../persistence/prepare.js'
import type { ExecutionScope } from './round.js'


// 同一运行可能先单发再批量准备，定时结果渠道按稳定引用只投递一次。
function fileKey(file: unknown) {
  if (file && typeof file === 'object') {
    if ('attach_id' in file && typeof file.attach_id === 'string') return 'attachment:' + file.attach_id
    if ('file_path' in file && typeof file.file_path === 'string') return 'path:' + file.file_path
  }
  return null
}

/** 同一后台等待目标只登记一次；登记后的续轮重复调用 agent_wait 不重复唤醒。 */
function backgroundWaitKey(wait: NonNullable<RunCheckpoint<unknown>['backgroundWaits']>[number]) {
  if ('waitId' in wait) return 'peer:' + JSON.stringify([
    wait.targets.map(item => [item.target, item.run_id ?? null, item.delivery_id ?? null]).sort(),
    wait.mode, wait.onInteraction,
  ])
  if ('shell' in wait) return 'shell'
  return 'child:' + wait.childParentRunId + ':' + wait.childId
}

export async function applyToolForRun<C>(scope: ExecutionScope<C>, call: ToolCall, result: ToolResult, advance = true, consumeInteractionId?: string): Promise<RunEvent> {
  const { identity, ports, controller, commit, finish } = scope
  const { logRun, observedAt, recordToolSchemaFailure } = scope.observation
  if (!scope.state || scope.state.context === null)
    throw new AgentRunError('invalid_state', '运行上下文缺失')
  if (result.kind === 'unknown') {
    logRun(identity, 'error', 'agent.tools.dispatch_failed', scope.state.round, { errorCode: 'result_unknown' })
    return finish('unknown', 'tool_result_unknown', '工具执行结果尚未确认，请查询后再继续。')
  }
  if (result.kind === 'waiting' && result.interaction.kind === 'confirmation' && scope.state.resolution?.status === 'confirmed') {
    // 已消费的确认不能再次弹同一授权门，也不能把“仍被拦截”伪装成执行成功。
    return scope.applyTool(call, { kind: 'completed', value: { status: 'error', code: 'confirmation_not_applied' }, successful: false, mutated: false }, advance, consumeInteractionId)
  }
  if (result.kind === 'waiting') {
    recordAgentObservation(ports.observation, {
      identity, kind: 'tool', name: call.name, at: observedAt(), round: scope.state.round,
      spanId: `${identity.runId}:round:${scope.state.round}:tool:${call.id}`,
      parentSpanId: `${identity.runId}:round:${scope.state.round}`, status: 'waiting',
      output: { interaction: result.interaction.kind }, attributes: { toolCallId: call.id },
    })
    if (controller.signal.aborted)
      return scope.applyTool(call, { kind: 'completed', value: { status: 'cancelled' }, successful: false, mutated: false }, advance, consumeInteractionId)
    let request = snapshotInteraction(result.interaction, call)
    if (scope.state.resolution?.status === 'confirmed')
      request = { ...request, afterConfirmation: true }
    const context = await ports.context.afterTool(scope.state.context, call, { kind: 'waiting', interaction: request }, scope.state.round)
    const queue = scope.state.queuedInteractions.filter((item) => item.id !== consumeInteractionId && item.toolCall.id !== call.id)
    return (await commit({
      context,
      queuedInteractions: advance ? [...queue, request] : [request, ...queue],
      callIndex: scope.state.callIndex + (advance ? 1 : 0), replayCall: null, replayResultReady: false,
      inflightCall: null, inflightCalls: scope.state.inflightCalls.filter((item) => item.id !== call.id), resolution: null,
    }, 'tool_done', { toolCallId: call.id, name: call.name, status: 'waiting' }))!
  }
  if (result.successful && call.name === 'search_tools') {
    const value = repeatedSearchHint(result.value, call.input, scope.state.displayTimeline, identity.runId)
    if (value !== result.value) result = { ...result, value }
  }
  if (!result.successful && result.executed === false) {
    const value = repeatedInputHint(result.value, scope.state.displayTimeline, identity.runId)
    if (value !== result.value) result = { ...result, value }
  }
  const wait = call.name === 'agent_wait' && result.successful && !call.parseError
    && ports.store.readBackgroundWaitTarget && scope.state.subagentWaitDeadline == null
    ? waitInput.safeParse(call.input) : null
  const waitedRun = result.value && typeof result.value === 'object' && 'run_id' in result.value
    && typeof result.value.run_id === 'string' ? result.value.run_id : undefined
  const waitTarget = wait?.success && await ports.store.readBackgroundWaitTarget?.(identity, wait.data.childId, waitedRun)
  const shellWait = call.name === 'agent_wait' && result.successful && ports.store.readBackgroundWaitTarget
    && !call.parseError && call.input && typeof call.input === 'object' && !Array.isArray(call.input)
    && !Object.keys(call.input).length && await ports.store.hasPendingShell?.(identity)
  const peer=call.name==='agent_wait'&&result.successful&&result.value&&typeof result.value==='object'
    && 'state' in result.value && result.value.state==='registered'&&'wait_id' in result.value&&'deadline' in result.value
    ? result.value:null
  const watch = call.input as import('../../models.js').PeerWait & {on_interaction?:'return'|'continue'}
  const pendingWaits = scope.state.backgroundWaits ?? []
  const backgroundWait = peer ? {
    toolCallId:call.id,waitId:String(peer.wait_id),deadlineMs:Date.parse(String(peer.deadline)),
    ...(result.waitBindings && { bindings: result.waitBindings }),
    targets: watch.targets.map((target, index) => {
      if (!target.target.startsWith('child:')) return target
      const result = 'results' in peer && Array.isArray(peer.results) ? peer.results[index] : undefined
      if (result?.target !== target.target || typeof result.run_id !== 'string')
        throw new AgentRunError('invalid_state', '等待缺少子运行绑定')
      return { target: target.target, run_id: result.run_id }
    }), mode:watch.mode??'any',onInteraction:watch.on_interaction??'return',
  } : shellWait ? { shell: true as const, toolCallId: call.id } : wait?.success && waitTarget ? {
    toolCallId: call.id, childId: waitTarget.deliveryKey ?? wait.data.childId, childParentRunId: waitTarget.parentRunId,
    deadlineMs: waitDeadline(Date.parse(ports.clock.now()), wait.data.timeout),
  } : null
  const repeatedWait = backgroundWait && pendingWaits.find(item => backgroundWaitKey(item) === backgroundWaitKey(backgroundWait))
  // 子任务、会话间与后台 Shell 等待共用同一回执：标明已登记，命中 registered 的 next_action，避免就绪轮询。
  if (backgroundWait && result.value && typeof result.value === 'object' && !Array.isArray(result.value)) {
    result = { ...result, value: {
      ...(result.value as Record<string, unknown>),
      ...(peer ? {} : { state: 'registered' }),
      background_wait: true,
      ...(repeatedWait && { already_registered: true }),
      ...(repeatedWait && 'waitId' in repeatedWait && {
        wait_id: repeatedWait.waitId, deadline: new Date(repeatedWait.deadlineMs).toISOString(),
      }),
    } }
  }
  const unified=(scope.state.context as {capabilities?:{collaborationGrants?:readonly string[]}}|null)?.capabilities?.collaborationGrants
  const collaboration = unified?.includes(call.name) || (call.name === 'agent_message' && unified?.includes('parent'))
  const projected = collaboration && result.successful
    ? projectAgentResult(collaborationEventName(call.name, call.input), result.value, call.input) : undefined
  const visibleResult = collaboration && result.successful
    ? {...result,value:{ok:true,data:projected}}:result
  const context = await ports.context.afterTool(scope.state.context, call, visibleResult, scope.state.round)
  const storedResult = scope.state.toolResults.find((item) => item.callId === call.id)?.result
  let artifact
  try {
    artifact = result.artifact === undefined ? undefined : normalizePersistentArtifact(storedResult?.kind === 'completed' ? storedResult.artifact : result.artifact)
  }
  catch {
    throw new ToolResultCheckpointUnavailable({ callId: call.id, successful: result.successful, mutated: result.mutated })
  }
  const isDisplayOnlyArtifact = artifact !== undefined && artifact !== null && typeof artifact === 'object' && !Array.isArray(artifact) && 'kind' in artifact && (artifact.kind === 'link_buttons' || artifact.kind === 'object_cards')
  const resultStatus = result.value && typeof result.value === 'object' && 'status' in result.value && ['cancelled', 'deferred'].includes(String(result.value.status)) ? String(result.value.status) : result.successful ? 'success' : 'error'
  if (!result.successful && result.value && typeof result.value === 'object' && !Array.isArray(result.value)
    && '_schema_recovery' in result.value) {
    const recovery = (result.value as Record<string, unknown>)._schema_recovery
    if (recovery && typeof recovery === 'object' && !Array.isArray(recovery)
      && (recovery as Record<string, unknown>).needed === true)
      recordToolSchemaFailure(identity, scope.state.context, call, scope.state.round,
        String((recovery as Record<string, unknown>).reason ?? 'validation_error'), result.value,
        `${identity.runId}:round:${scope.state.round}:tool:${call.id}`)
  }
  const skill = result.successful ? skillInjectionMetadata(result.value) : null
  if (skill)
    recordAgentObservation(ports.observation, {
      identity, kind: 'context', name: 'Skill context injected', at: observedAt(), round: scope.state.round,
      spanId: `${identity.runId}:round:${scope.state.round}:skill:${call.id}`,
      parentSpanId: `${identity.runId}:round:${scope.state.round}:tool:${call.id}`, status: 'success',
      input: skill, output: { skill: skill.skill, content_digest: skill.content_digest },
      attributes: { context_source: 'skill_body', skill: skill.skill, action: 'loaded', source: skill.source },
    })
  if (!result.successful)
    logRun(identity, 'warn', 'agent.tools.dispatch_failed', scope.state.round, { errorCode: 'tool_failed', executed: result.executed !== false, mutated: result.mutated })
  recordAgentObservation(ports.observation, {
    identity, kind: 'tool', name: call.name, at: observedAt(), round: scope.state.round,
    spanId: `${identity.runId}:round:${scope.state.round}:tool:${call.id}`,
    parentSpanId: `${identity.runId}:round:${scope.state.round}`, status: resultStatus,
    output: result.value, attributes: { toolCallId: call.id, successful: result.successful, mutated: result.mutated },
  })
  const startedSubagent = result.successful && call.name === 'agent_message' && call.input
    && typeof call.input === 'object' && 'action' in call.input
    && (call.input.action === 'spawn' || Boolean(result.value && typeof result.value === 'object'
      && 'started' in result.value && result.value.started === true))
  const resumedChildId = startedSubagent && result.value && typeof result.value === 'object'
    && 'childId' in result.value && typeof result.value.childId === 'string' ? result.value.childId : undefined
  const backgroundChildId = startedSubagent && call.input && typeof call.input === 'object'
    && 'allowBackgroundReport' in call.input && call.input.allowBackgroundReport === true
    && result.value && typeof result.value === 'object' && 'run' in result.value
    && result.value.run && typeof result.value.run === 'object' && 'childId' in result.value.run
    && typeof result.value.run.childId === 'string' ? result.value.run.childId : undefined
  const timedOutChildId = call.name === 'agent_wait' && result.value && typeof result.value === 'object'
    && 'timedOut' in result.value && result.value.timedOut === true && 'childId' in result.value
    && typeof result.value.childId === 'string' ? result.value.childId : undefined
  const releasedChildId = backgroundChildId || timedOutChildId
  const rawPresented = await ports.presentToolResult(result.value, { identity, round: scope.state.round, call })
  const nextAction = projected && typeof projected === 'object' && !Array.isArray(projected)
    && typeof (projected as Record<string, unknown>).next_action === 'string'
    ? (projected as Record<string, unknown>).next_action as string : undefined
  const presented = projectPersistentToolResult(nextAction && rawPresented && typeof rawPresented === 'object' && !Array.isArray(rawPresented)
    ? { ...(rawPresented as Record<string, unknown>), next_action: nextAction } : rawPresented, true)
  const additions = artifact === undefined || isDisplayOnlyArtifact ? [] : artifactFiles(artifact) ?? [artifact]
  const seen = call.name === 'send_item' && additions.length ? new Set(scope.state.files.map(fileKey)) : null
  const files = additions.filter(file => {
    if (!seen) return true
    const key = fileKey(file)
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return (await commit({
    context,
    ...(backgroundWait && !repeatedWait ? { backgroundWaits: [...pendingWaits, backgroundWait] } : {}),
    ...(resumedChildId && scope.state.backgroundSubagentIds?.includes(resumedChildId)
      ? { backgroundSubagentIds: scope.state.backgroundSubagentIds.filter(id => id !== resumedChildId) } : {}),
    ...(releasedChildId ? { backgroundSubagentIds: [...new Set([...(scope.state.backgroundSubagentIds ?? []), releasedChildId])] } : {}),
    ...(call.name === 'agent_wait' ? { subagentWaitDeadline: null } : {}),
    ...(startedSubagent && ports.store.readSubagentFinals ? { acceptsSubagentFinals: true } : {}),
    queuedInteractions: scope.state.queuedInteractions.filter((item) => item.id !== consumeInteractionId),
    inflightCall: null,
    inflightCalls: scope.state.inflightCalls.filter((item) => item.id !== call.id),
    callIndex: scope.state.callIndex + (advance ? 1 : 0), replayCall: null, replayResultReady: false,
    resolution: null,
    completedToolCount: scope.state.completedToolCount + (result.executed === false || resultStatus === 'cancelled' || resultStatus === 'deferred' ? 0 : 1),
    mutated: scope.state.mutated || result.mutated,
    files: files.length ? [...scope.state.files, ...files] : scope.state.files,
    emptyRetries: result.successful ? 0 : scope.state.emptyRetries,
    replyState: toolReplyProgress(scope.state.replyState, result.successful),
  }, 'tool_done', { toolCallId: call.id, name: call.name, status: resultStatus, result: presented, ...(artifact === undefined ? {} : { artifact }) }))!
}
