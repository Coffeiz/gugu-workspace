import { collaborationInputError, collaborationCall } from '../../tools/agents/directory.js'
import { mergeUsage } from '../../context/budget.js'
import type { ProviderCursor, ReplyChoice, ReplyGateCall, SanitizerCheckpoint, ToolPlan, ToolResult, Usage } from '../../models.js'
import { AgentRunError } from '../../models.js'
import { portableSnapshot, snapshotToolCall } from '../../context/history/canonical-history.js'
import { recordAgentObservation } from '../../observation.js'
import { cancellable } from '../lifecycle/cancellation.js'
import { decideReplyGate, toolReplyProgress } from '../lifecycle/transition.js'
import { providerStreamLifetime } from './streaming.js'
import { rejectAdapterCall } from '../../tools/meta/call-adapter.js'
import { projectProviderDiagnostic } from '../observation/provider-diagnostics.js'
import { sameRecoveryBoundary, sanitizerCheckpoint, snapshotCursor } from '../lifecycle/provider-recovery.js'
import { partitionToolPlan } from './tool-plan.js'
import type { ActiveRound, RoundStep } from './round.js'

/** 模型增量的分块提交阈值：达到任一条件即落一次事件与 checkpoint。 */
const TOKEN_FLUSH_CHARS = 256
const TOKEN_FLUSH_MS = 200

export async function* runProviderRound<C>(scope: ActiveRound<C>): RoundStep {
  const { identity, ports, controller, commit, checkCancellation, rejectPendingOverflow, finish, canSteer, steerPending, reportProviderFailure, pausePersistent, encodeResult } = scope
  const { logRun, observedAt, observePhase } = scope.observation
  const providerLifetime = providerStreamLifetime(controller.signal)
  const request = { identity, round: scope.state.round, persistentUntil: scope.state.persistentUntil, persistentRenewal: scope.state.persistentRenewal, persistentStandard: scope.state.persistentStandard, context: scope.state.context, signal: providerLifetime.signal, replyChoice: scope.state.replyChoice }
  const sanitizer = ports.createStreamSanitizer({ identity, round: scope.state.round })
  let sanitizerTouched = false
  let sanitizerFlushed = false
  const captureSanitizer = (): SanitizerCheckpoint => sanitizerFlushed || !sanitizerTouched ? { kind: 'clean' } : sanitizerCheckpoint(sanitizer)
  // 模型增量按块提交：逐 token 落库会把累积全文与整份 checkpoint 反复重写，
  // 单轮产生 O(n²) 的事件存储和百 MB 级写入。这里按字节与时间双阈值合并，
  // 游标与正文同步推进；未提交的增量在崩溃后由 Provider 按游标重放，不丢内容。
  let pendingToken = ''
  let pendingTokenSince = observedAt()
  // 分块提交下 checkpoint 里的游标会滞后，连续性判定改用本轮已见游标。
  let streamCursorSequence = scope.state.providerCursor?.sequence ?? 0
  let streamCursorReference = scope.state.providerCursor?.reference ?? null
  const streamPatchAt = (at: ProviderCursor | null) => ({ providerCursor: at ?? scope.state.providerCursor, sanitizerCheckpoint: captureSanitizer() })
  async function* flushPendingToken(cursor: ProviderCursor | null, usage?: Usage) {
    if (!pendingToken) return
    const chunk = pendingToken
    pendingToken = ''
    pendingTokenSince = observedAt()
    const patch = { ...streamPatchAt(cursor), text: scope.state.text + chunk, ...(usage ? { usage } : {}) }
    if (scope.state.goalMode || scope.state.replyState.guardPending || scope.state.replyChoice === 'pending')
      await commit(patch)
    else
      yield (await commit(patch, 'token', { text: chunk }))!
  }
  let stream
  let recovering = false
  if (scope.providerRecovery) {
    const recoveryStartedAt = observedAt()
    const boundary = Object.freeze({
      identity, round: scope.state.round, runSequence: scope.state.sequence, roundText: scope.state.text,
      cursor: scope.state.providerCursor ? snapshotCursor(scope.state.providerCursor) : null, sanitizer: Object.freeze({ ...scope.state.sanitizerCheckpoint }),
    })
    const recoverable = scope.state.sanitizerCheckpoint.kind !== 'unavailable' && (scope.state.sanitizerCheckpoint.kind !== 'reference' || !!sanitizer.restore) && (scope.state.providerCursor !== null || !scope.state.text)
    try {
      const recovery = recoverable && ports.provider.recover ? await cancellable(ports.provider.recover!(request, boundary), controller.signal) : null
      if (recovery?.boundary && sameRecoveryBoundary(boundary, recovery.boundary)) {
        if (scope.state.sanitizerCheckpoint.kind === 'reference') {
          await sanitizer.restore!(scope.state.sanitizerCheckpoint, { identity, round: scope.state.round })
          sanitizerTouched = true
        }
        stream = recovery.stream
        recovering = true
      }
      else
        stream = null
      observePhase(identity, 'Provider round resumed', recoveryStartedAt, scope.state.round,
        stream ? 'success' : 'unknown', { recovered: !!stream })
    }
    catch (error) {
      observePhase(identity, 'Provider round resumed', recoveryStartedAt, scope.state.round,
        error instanceof AgentRunError && error.code === 'cancelled' ? 'cancelled' : 'error')
      throw error
    }
    scope.providerRecovery = false
    if (!stream) {
      providerLifetime.abort()
      const rejected = await rejectPendingOverflow()
      if (rejected)
        yield rejected
      yield await finish('unknown', 'provider_result_unknown', '上一次模型请求的结果尚未确认，请重新查询运行状态。')
      return 'stop'
    }
  }
  else
    stream = ports.provider.stream(request)
  const iterator = stream[Symbol.asyncIterator]()
  let pendingRead: ReturnType<typeof iterator.next> | undefined
  let pendingTokenCursor: ProviderCursor | null = null
  let complete = false
  let overflow = false
  let preempted = false
  let nextSteerCheck = Date.now() + 500
  try {
    while (true) {
      if (canSteer() && Date.now() >= nextSteerCheck) {
        nextSteerCheck = Date.now() + 500
        if (await steerPending()) {
          preempted = true
          break
        }
      }
      pendingRead ??= cancellable(iterator.next(), controller.signal)
      let timer: ReturnType<typeof setTimeout> | undefined
      const tokenDelay = pendingToken ? TOKEN_FLUSH_MS - (observedAt() - pendingTokenSince) : Infinity
      const steerDelay = canSteer() ? nextSteerCheck - Date.now() : Infinity
      const delay = Math.min(tokenDelay, steerDelay)
      const next = await (Number.isFinite(delay) ? Promise.race([
        pendingRead,
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), Math.max(0, delay)) }),
      ]) : pendingRead).finally(() => clearTimeout(timer))
      if (next === null) {
        if (tokenDelay <= steerDelay) yield* flushPendingToken(pendingTokenCursor)
        continue
      }
      pendingRead = undefined
      if (next.done) {
        yield* flushPendingToken(pendingTokenCursor)
        break
      }
      const item = next.value
      if (item.type === 'thinking') {
        // 展示事件不包含模型思考内容，也不推进 Provider 续接游标。
        yield (await commit({}, 'provider_thinking', {}))!
        continue
      }
      const cursor = item.cursor ? snapshotCursor(item.cursor) : null
      if (cursor && streamCursorSequence > 0) {
        if (cursor.sequence < streamCursorSequence || cursor.sequence === streamCursorSequence && cursor.reference === streamCursorReference)
          continue
      }
      if ((cursor && cursor.sequence !== streamCursorSequence + 1) || (recovering && !cursor)) {
        const rejected = await rejectPendingOverflow()
        if (rejected)
          yield rejected
        yield await finish('unknown', 'provider_resume_gap', '模型续接事件不完整，未继续执行工具，请重新查询运行状态。')
        return 'stop'
      }
      if (cursor) { streamCursorSequence = cursor.sequence; streamCursorReference = cursor.reference }
      const streamPatch = (at: ProviderCursor | null = cursor) => streamPatchAt(at)
      if (item.type === 'token') {
        sanitizerTouched = true
        const text = sanitizer.feed(item.text)
        pendingTokenCursor = cursor
        if (text) {
          pendingToken += text
          const now = observedAt()
          if (pendingToken.length >= TOKEN_FLUSH_CHARS || now - pendingTokenSince >= TOKEN_FLUSH_MS)
            yield* flushPendingToken(cursor)
        }
        else if (!pendingToken)
          await commit(streamPatch(cursor))
      }
      else if (item.type === 'usage') {
        if (![item.usage.input, item.usage.output, item.usage.cacheRead, item.usage.cacheWrite, ...(item.usage.contextInput === null ? [] : [item.usage.contextInput])].every((value) => Number.isSafeInteger(value) && value >= 0)) {
          throw new AgentRunError('invalid_state', '模型用量数据无效')
        }
        recordAgentObservation(ports.observation, {
          identity, kind: 'provider', name: 'usage', at: observedAt(), round: scope.state.round,
          spanId: `${identity.runId}:round:${scope.state.round}:provider`,
          parentSpanId: `${identity.runId}:round:${scope.state.round}`, status: 'success', usage: item.usage,
        })
        // 推进用量游标时一并保存未落库的正文。中途退出也不会丢失用量或重放增量。
        if (pendingToken) yield* flushPendingToken(cursor, item.usage)
        else await commit({ ...streamPatch(), usage: item.usage })
      }
      else if (item.type === 'diagnostic') {
        const diagnostic = projectProviderDiagnostic(item.data)
        yield* flushPendingToken(cursor)
        yield (await commit({ ...streamPatch(), providerRounds: [...scope.state.providerRounds, diagnostic] }, 'provider_diagnostic', diagnostic))!
      }
      else if (item.type === 'retry') {
        if (!Number.isSafeInteger(item.attempt) || item.attempt < 1 || !Number.isSafeInteger(item.maxRetries) || item.maxRetries < item.attempt || !Number.isSafeInteger(item.nextRetryMs) || item.nextRetryMs < 0)
          throw new AgentRunError('invalid_state', '模型重试事件无效')
        const errorCode = ['rate_limited', 'timeout', 'transport', 'upstream_busy', 'stream_recovery'].includes(item.errorCode) ? item.errorCode : 'unknown'
        logRun(identity, 'info', 'agent.provider.retry', scope.state.round, { ...item.interruption, attempt: item.attempt, maxRetries: item.maxRetries, nextRetryMs: item.nextRetryMs, errorCode })
        yield* flushPendingToken(cursor)
        yield (await commit(streamPatch(), 'retry', { attempt: item.attempt, maxRetries: item.maxRetries, nextRetryMs: item.nextRetryMs, errorCode }))!
      }
      else if (item.type === 'error') {
        reportProviderFailure(item.error, item.contextOverflow === true)
        // 出错与上下文溢出前先提交待写增量，否则已收到的正文尾部会随运行失败一起丢失。
        yield* flushPendingToken(cursor)
        if (item.contextOverflow && scope.state.overflowRetries < 1) {
          overflow = true
          break
        }
        throw item.error
      }
      else {
        if (complete)
          throw new AgentRunError('invalid_state', '模型轮次重复结束')
        const incomplete = !!(item.incompleteReason ?? '').trim() || ['length', 'max_tokens', 'incomplete'].includes((item.finishReason ?? '').toLowerCase())
        const finishReason = (item.finishReason ?? '').toLowerCase()
        const incompleteReason = (item.incompleteReason ?? '').toLowerCase()
        const safeFinishReason = ['stop', 'end_turn', 'tool_calls', 'tool_use', 'length', 'max_tokens', 'incomplete', 'failed', 'content_filter'].includes(finishReason) ? finishReason : 'unknown'
        const safeIncompleteReason = ['max_output_tokens', 'content_filter', 'unknown'].includes(incompleteReason) ? incompleteReason : incompleteReason ? 'other' : ''
        const hasText = !!item.text.trim()
        const requiresTools = item.requiresTools ?? item.calls.length > 0
        recordAgentObservation(ports.observation, {
          identity, kind: 'provider', name: 'complete', at: observedAt(), round: scope.state.round,
          spanId: `${identity.runId}:round:${scope.state.round}:provider`,
          parentSpanId: `${identity.runId}:round:${scope.state.round}`, status: incomplete ? 'incomplete' : 'success',
          output: item.text,
          attributes: { finish_reason: safeFinishReason, incomplete_reason: safeIncompleteReason, has_text: hasText, tool_call_count: item.calls.length },
        })
        logRun(identity, 'info', 'agent.provider.round_result', scope.state.round, {
          toolCallCount: item.calls.length, hasText, requiresTools, goalMode: scope.state.goalMode,
          toolCallsUsed: scope.state.completedToolCount, outputTokens: scope.state.usage.output,
        })
        if (incomplete)
          logRun(identity, 'warn', 'agent.provider.incomplete', scope.state.round, {
            finishReason: safeFinishReason, incompleteReason: safeIncompleteReason || 'unknown', hasText,
            toolCallCount: item.calls.length, outputTokens: scope.state.usage.output,
          })
        else if (!hasText && !item.calls.length)
          logRun(identity, 'warn', 'agent.provider.empty', scope.state.round, { finishReason: safeFinishReason })
        complete = true
        // 常规完成随回合边界累计用量。中途退出仍由终态按 usageAppliedRound 结算一次。
        const roundUsage = scope.state.usageAppliedRound === scope.state.round ? undefined
          : { totalUsage: mergeUsage(scope.state.totalUsage, scope.state.usage), usageAppliedRound: scope.state.round }
        if (roundUsage && (scope.state.overflowRecoveryPending || scope.state.persistentUntil || incomplete))
          await commit(roundUsage)
        if (scope.state.overflowRecoveryPending)
          yield (await commit({ overflowRecoveryPending: false }, 'compaction', { phase: 'completed', reason: 'provider_overflow', applied: true }))!
        if (scope.state.persistentUntil && incompleteReason === 'reasoning_deadline_exceeded') {
          const context = await ports.context.afterRound(scope.state.context, { text: '', calls: [], continuation: item.continuation }, scope.state.round)
          yield await pausePersistent(context)
          return 'stop'
        }
        if (incomplete) {
          yield await finish('failed', 'provider_incomplete', item.calls.length ? '模型响应不完整，未执行其中的工具调用。请缩短请求或调高输出 Token 预算后重试。' : '模型输出未完整结束；当前内容可能被截断，请继续追问或调高输出 Token 预算。')
          return 'stop'
        }
        // 整轮游标由工具计划提交确认；提前提交正文时保留可恢复的文本游标。
        yield* flushPendingToken(pendingTokenCursor)
        const tail = sanitizer.flush()
        sanitizerFlushed = true
        if (!item.calls.length && (item.sawPseudoToolCall || sanitizer.sawPseudoToolCall) && !scope.state.pseudoToolRetryPending && (scope.state.pseudoToolRetries ?? 0) < 3 && ports.context.appendReminder && scope.state.context) {
          const attempt = (scope.state.pseudoToolRetries ?? 0) + 1
          logRun(identity, 'warn', 'agent.provider.pseudo_tool_retry', scope.state.round, { attempt })
          const corrected = await ports.context.appendReminder(
            scope.state.context,
            '上一条回复把工具调用输出成了文本 XML（<invoke>），系统未执行任何工具。请直接通过结构化工具调用（tool_use / tool_calls）重新发起需要执行的工具，不要在正文里写 <invoke> 标签。',
          )
          await commit({
            context: corrected,
            pseudoToolRetries: attempt,
            pseudoToolRetryPending: true,
            phase: 'idle',
            text: '',
            providerCursor: null,
            sanitizerCheckpoint: { kind: 'clean' },
          })
          return 'continue'
        }
        const text = ports.sanitizeText(item.text).trim()
        const visibleText = !scope.state.goalMode && !scope.state.replyState.guardPending && scope.state.replyChoice === 'disabled'
        if (tail) {
          if (scope.state.goalMode || scope.state.replyState.guardPending || scope.state.replyChoice === 'pending')
            await commit({ text: scope.state.text + tail, sanitizerCheckpoint: captureSanitizer() })
          else
            yield (await commit({ text: scope.state.text + tail, sanitizerCheckpoint: captureSanitizer() }, 'token', { text: tail }))!
        }
        if (visibleText && text && item.calls.length)
          yield (await commit({}, 'text_end', { text }))!
        const wireCalls = Object.freeze(item.calls.map(snapshotToolCall))
        const ids = new Set<string>()
        for (const call of wireCalls) {
          if (!call.id || !call.name || ids.has(call.id))
            throw new AgentRunError('invalid_state', '工具调用身份无效')
          ids.add(call.id)
        }
        const unavailableIds = new Set(wireCalls.filter(call =>
          ports.context.isRoundToolAvailable?.(request.context, call.name) === false).map(call => call.id))
        const adapterResults: { callId: string; result: ToolResult }[] = []
        const calls = Object.freeze(await Promise.all(wireCalls.map(async call => {
          if (unavailableIds.has(call.id)) {
            adapterResults.push({ callId: call.id, result: {
              kind: 'completed', successful: false, mutated: false, executed: false,
              value: { ...(ports.tools.unavailableTool?.(call.name) ?? { error: '工具不存在或未开放' }), next_action: '请从当前工具目录选择已开放的工具，勿重复调用此工具。' },
            } })
            return call
          }
          const grants = (request.context as { capabilities?: { collaborationGrants?: readonly string[] } } | null)?.capabilities?.collaborationGrants
          const translated = collaborationCall(call,grants)
          if (!translated) {
            adapterResults.push({callId:call.id,result:collaborationInputError(call, grants) ?? rejectAdapterCall('该操作未开放，请从当前工具目录选择可用操作。')})
            return call
          }
          call = snapshotToolCall(translated)
          if (call.name !== 'call_tool' || !ports.tools.resolveCall) return call
          const target = await ports.tools.resolveCall(call, identity, controller.signal)
          if ('call' in target) return snapshotToolCall(target.call)
          adapterResults.push({ callId: call.id, result: rejectAdapterCall(target.error, target.error_code) })
          return call
        })))
        let gate: { choice: ReplyChoice; blocked: readonly { readonly id: string; readonly code: string }[] } = { choice: scope.state.replyChoice, blocked: [] }
        let gateCalls: { id: string; kind: ReplyGateCall }[] = []
        if (scope.state.replyChoice !== 'disabled') {
          if (!ports.replyGate)
            throw new AgentRunError('invalid_state', '群回复门策略端口缺失')
          gateCalls = await Promise.all(calls.map(async (call) => ({ id: call.id, kind: unavailableIds.has(call.id) ? 'invalid' as const : await ports.replyGate!.classifyCall(scope.state.context!, call) })))
          if (gateCalls.some((call) => !['decline', 'business', 'invalid'].includes(call.kind)))
            throw new AgentRunError('invalid_state', '群回复门调用分类无效')
          gate = decideReplyGate(scope.state.replyChoice, text, gateCalls)
        }
        if (gate.blocked.length)
          logRun(identity, 'warn', 'agent.reply_gate.blocked', scope.state.round, { count: gate.blocked.length, choice: gate.choice })
        const roundContextStartedAt = observedAt()
        let context: C
        try {
          context = await ports.context.afterRound(scope.state.context, { text, calls: wireCalls, contextInput: scope.state.usage.contextInput, ...(item.continuation === undefined ? {} : { continuation: item.continuation }), ...(item.cacheAnchor === undefined ? {} : { cacheAnchor: portableSnapshot(item.cacheAnchor) }), ...(item.consumedInitialMedia === undefined ? {} : { consumedInitialMedia: portableSnapshot(item.consumedInitialMedia) as unknown as typeof item.consumedInitialMedia }) }, scope.state.round)
          observePhase(identity, 'Round context and tool schemas refreshed', roundContextStartedAt, scope.state.round, 'success', {
            toolCalls: wireCalls.length,
          })
        }
        catch (error) {
          observePhase(identity, 'Round context and tool schemas refreshed', roundContextStartedAt, scope.state.round,
            error instanceof AgentRunError && error.code === 'cancelled' ? 'cancelled' : 'error', { toolCalls: wireCalls.length })
          throw error
        }
        const plannable = calls.filter(call => !adapterResults.some(item => item.callId === call.id))
        let plan: ToolPlan = plannable.length && ports.tools.plan && gate.choice !== 'silent' ? await ports.tools.plan(plannable, identity) : { mode: 'serial' }
        const gateResults = calls.flatMap<{ callId: string; result: ToolResult }>((call) => {
          if (unavailableIds.has(call.id)) return []
          const blocked = gate.blocked.find((item) => item.id === call.id)
          if (blocked)
            return [{ callId: call.id, result: { kind: 'completed', value: { error: blocked.code }, successful: false, mutated: false, executed: false } }]
          if (gate.choice === 'silent' && gateCalls.find((item) => item.id === call.id)?.kind === 'decline')
            return [{ callId: call.id, result: { kind: 'completed', value: { status: 'silent' }, successful: true, mutated: false, executed: false } }]
          if (gate.choice === 'silent')
            return [{ callId: call.id, result: { kind: 'completed', value: { error: 'tool_call_invalid' }, successful: false, mutated: false, executed: false } }]
          return []
        })
        if (gateResults.length)
          plan = { ...plan, isolatedResults: [...(plan.isolatedResults ?? []).filter((item) => !gateResults.some((gate) => gate.callId === item.callId)), ...gateResults], ...(plan.mode === 'parallel' ? { serialCallIds: (plan.serialCallIds ?? []).filter((id) => !gateResults.some((gate) => gate.callId === id)) } : {}) }
        if (adapterResults.length)
          plan = { ...plan, isolatedResults: [...(plan.isolatedResults ?? []), ...adapterResults.filter(item => !gateResults.some(gate => gate.callId === item.callId))] }
        const partition = partitionToolPlan(calls, plan)
        for (let index = 0;index < partition.toolResults.length;index++) {
          const item = partition.toolResults[index]!
          const call = calls.find((call) => call.id === item.callId)!
          partition.toolResults[index] = { callId: item.callId, result: await encodeResult(call, item.result) }
        }
        const buffered = scope.state.goalMode || scope.state.replyState.guardPending || gate.choice === 'silent' || gate.choice === 'pending'
        if (scope.state.replyChoice === 'pending' && gate.choice === 'reply' && text && !scope.state.goalMode && !scope.state.replyState.guardPending)
          yield (await commit({}, 'token', { text }))!
        const until = item.continuation && typeof item.continuation === 'object' && 'until' in item.continuation
          ? item.continuation.until : undefined
        const ended = await commit({
          ...(scope.state.usageAppliedRound === scope.state.round ? {} : roundUsage),
          ...(scope.state.persistentUntil && typeof until === 'number' && Number.isSafeInteger(until)
            ? { persistentUntil: Math.min(scope.state.persistentUntil, until) } : {}),
          persistentRenewal: undefined, context, text, calls, callIndex: 0, phase: calls.length ? 'tools' : 'decision',
          ...streamPatch(),
          replyChoice: gate.choice,
          roundRequiresTools: item.requiresTools ?? calls.length > 0,
          ...(calls.length && scope.state.pseudoToolRetryPending ? { pseudoToolRetryPending: false } : {}),
          replyState: calls.length ? toolReplyProgress(scope.state.replyState) : scope.state.replyState,
          ...partition, toolsDispatched: false, queuedInteractions: [], replayCall: null,
          roundTexts: text && !buffered ? [...scope.state.roundTexts, text] : scope.state.roundTexts,
        }, buffered ? undefined : 'round_end', { text })
        if (ended)
          yield ended
        break
      }
    }
  }
  catch (error) {
    if (controller.signal.aborted || error instanceof AgentRunError && error.code === 'cancelled')
      yield* flushPendingToken(pendingTokenCursor)
    throw error
  }
  finally {
    // 先中止本轮网络再等待回收。它与Run取消信号分离，清理异常不会冒充用户取消。
    const closing = providerLifetime.close(iterator)
    if (closing) await closing
  }
  // 合作式 Provider 会在取消后直接结束流；这仍然是取消，不能误判续轮截断。
  if (controller.signal.aborted)
    throw new AgentRunError('cancelled', '当前任务已取消')
  if (preempted) {
    await checkCancellation()
    yield* flushPendingToken(pendingTokenCursor)
    const text = scope.state.text.trim()
    const visible = !scope.state.goalMode && !scope.state.replyState.guardPending && scope.state.replyChoice === 'disabled'
    const context = visible && text
      ? await ports.context.afterRound(scope.state.context, { text, calls: [], contextInput: scope.state.usage.contextInput }, scope.state.round)
      : scope.state.context
    const event = await commit({
      phase: 'idle', context, providerCursor: null, sanitizerCheckpoint: { kind: 'clean' },
      roundTexts: visible && text ? [...scope.state.roundTexts, text] : scope.state.roundTexts,
      ...(scope.state.usageAppliedRound !== scope.state.round
        ? { totalUsage: mergeUsage(scope.state.totalUsage, scope.state.usage), usageAppliedRound: scope.state.round } : {}),
    }, visible && text ? 'round_end' : undefined, { text })
    if (event) yield event
    return 'continue'
  }
  if (overflow) {
    yield (await commit({ overflowRecoveryPending: true }, 'compaction', { phase: 'started', reason: 'provider_overflow' }))!
    await checkCancellation()
    const compactionStartedAt = observedAt()
    let recovered: Awaited<ReturnType<typeof ports.context.recoverOverflow>>
    try {
      recovered = await ports.context.recoverOverflow(scope.state.context, scope.state.overflowRetries + 1, controller.signal)
      observePhase(identity, 'Context overflow recovery', compactionStartedAt, scope.state.round,
        recovered.applied ? 'success' : 'skipped', { applied: recovered.applied, attempt: scope.state.overflowRetries + 1 })
      logRun(identity, recovered.applied ? 'info' : 'warn', 'agent.context.overflow_recovery', scope.state.round,
        { applied: recovered.applied, attempt: scope.state.overflowRetries + 1 })
    }
    catch (error) {
      observePhase(identity, 'Context overflow recovery', compactionStartedAt, scope.state.round,
        error instanceof AgentRunError && error.code === 'cancelled' ? 'cancelled' : 'error', { attempt: scope.state.overflowRetries + 1 })
      throw error
    }
    if (!recovered.applied) {
      if (recovered.context !== scope.state.context)
        await commit({ context: recovered.context })
      yield (await commit({ overflowRecoveryPending: false }, 'compaction', { phase: 'completed', reason: 'not_applied', applied: false }))!
      yield await finish('failed', 'context_overflow', '当前上下文过长，无法继续本次请求。')
      return 'stop'
    }
    await commit({ context: recovered.context, overflowRetries: scope.state.overflowRetries + 1, overflowRecoveryPending: true, phase: 'idle', round: scope.state.round - 1 })
    return 'continue'
  }
  if (!complete) {
    const rejected = await rejectPendingOverflow()
    if (rejected)
      yield rejected
    yield await finish('failed', 'incomplete_continuation', '工具结果已返回，但后续回复没有完成，请重试。')
    return 'stop'
  }
  return 'continue'
}
