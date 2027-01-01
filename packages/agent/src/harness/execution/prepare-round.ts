import { formatReceiptFields } from '../../providers/tool-result-format.js'
import { agentFields } from '../../tools/agents/receipt.js'
import type { RunEvent } from '../../models.js'
import { AgentRunError } from '../../models.js'
import { emptyRunUsage } from '../lifecycle/transition.js'
import { contextSummaryMetrics } from '../observation/lifecycle.js'
import { updateDisplayItem } from '../events/display-timeline.js'
import { projectPersistentToolResult } from './tool-projection.js'
import type { ActiveRound, RoundStep } from './round.js'

export async function* prepareRound<C>(scope: ActiveRound<C>, roundStarted: number | undefined): RoundStep {
  const { identity, ports, controller, commit, checkCancellation, finish } = scope
  const { logRun, observedAt, observePhase } = scope.observation
  let previous = roundStarted
  const timings: Record<string, number> = {}
  const mark = (key: string) => {
    if (previous === undefined) return
    const now = observedAt()
    timings[key] = Math.max(0, now - previous)
    previous = now
  }
  mark('cancel_lease_ms')
  if (scope.state.maxRounds !== null && scope.state.round >= scope.state.maxRounds) {
    logRun(identity, 'warn', 'agent.run.round_limit', scope.state.round, { used: scope.state.round, limit: scope.state.maxRounds })
    yield await finish('failed', 'round_limit', '运行已达到执行轮次上限。')
    return 'stop'
  }
  // 只有确实要发下一次模型请求时才按上一轮实际用量压缩。
  if (scope.state.round > 0 && scope.state.usageAppliedRound === scope.state.round
    && !scope.state.overflowRecoveryPending && scope.state.usage.contextInput !== null) {
    const compactionStartedAt = observedAt()
    const before = contextSummaryMetrics(ports.observation && ports.observationSnapshot?.(scope.state.context))
    let adjusted: Awaited<ReturnType<typeof ports.context.afterUsage>>
    let announced = false
    try {
      let announce!: (event: RunEvent) => void
      let rejectAnnouncement!: (error: unknown) => void
      const start = new Promise<RunEvent>((resolve, reject) => {
        announce = resolve
        rejectAnnouncement = reject
      })
      let release!: (proceed: boolean) => void
      const resume = new Promise<boolean>(resolve => { release = resolve })
      const work = ports.context.afterUsage(scope.state.context, scope.state.usage, controller.signal, async () => {
        try {
          const event = await commit({}, 'compaction', { phase: 'started', reason: 'usage_threshold' })
          announce(event!)
        } catch (error) {
          rejectAnnouncement(error)
          throw error
        }
        if (!await resume)
          throw new AgentRunError('cancelled', '当前任务已取消')
      })
      const first = await Promise.race([
        start.then(event => ({ event })),
        work.then(result => ({ result })),
      ])
      if ('event' in first) {
        announced = true
        let proceed = false
        try {
          yield first.event
          proceed = true
        } finally {
          release(proceed)
        }
        adjusted = await work
      } else {
        adjusted = first.result
      }
      const after = contextSummaryMetrics(ports.observation && ports.observationSnapshot?.(adjusted.context))
      observePhase(identity, 'Context compaction', compactionStartedAt, scope.state.round,
        adjusted.applied ? 'success' : 'skipped', {
          phase: 'completed', applied: adjusted.applied, reason: adjusted.reason ?? 'not_applied',
          before_messages: before.message_count, after_messages: after.message_count,
          before_summary_count: before.summary_count, after_summary_count: after.summary_count,
          before_summary_chars: before.summary_chars, after_summary_chars: after.summary_chars,
        })
      if (!adjusted.applied && adjusted.reason !== 'below_threshold') {
        const failed = adjusted.reason === 'failed'
        logRun(identity, failed ? 'error' : 'info', failed ? 'agent.context.compaction_failed' : 'agent.context.compaction_skipped', scope.state.round,
          { reason: failed ? 'summary_failed' : adjusted.reason ?? 'not_applied' })
      }
    }
    catch (error) {
      observePhase(identity, 'Context compaction', compactionStartedAt, scope.state.round,
        error instanceof AgentRunError && error.code === 'cancelled' ? 'cancelled' : 'error', {
          phase: 'failed', reason: 'error', before_messages: before.message_count,
          before_summary_count: before.summary_count, before_summary_chars: before.summary_chars,
        })
      throw error
    }
    if (adjusted.applied || announced)
      yield (await commit({ context: adjusted.context }, 'compaction', {
        phase: 'completed', reason: adjusted.applied ? 'usage' : adjusted.reason ?? 'not_applied', applied: adjusted.applied,
      }))!
    else if (adjusted.context !== scope.state.context)
      await commit({ context: adjusted.context })
  }
  mark('compaction_ms')
  let nextContext: C = scope.state.context
  const steered = ports.context.appendSteeredInput
    ? await ports.store.readSteeredInput?.(identity) ?? [] : []
  mark('steering_ms')
  const finals = scope.queuedFinals ?? (scope.state.acceptsSubagentFinals ? await ports.store.readSubagentFinals?.(identity) : undefined) ?? []
  scope.queuedFinals = undefined
  mark('subagent_ms')
  // 已登记的回执由宿主按会话鉴权。后续禁用等待工具也必须消费，避免反复唤醒。
  const messages = scope.queuedInbox ?? ((scope.state.acceptsSubagentFinals || ports.acceptsAgentInbox || ports.store.readBackgroundWaitTarget ? await ports.store.readAgentInbox?.(identity) : undefined) ?? [])
  scope.queuedInbox = undefined
  mark('inbox_ms')
  if ((finals.length || messages.length) && !ports.context.appendReminder)
    throw new AgentRunError('invalid_state', '运行不支持追加消息')
  const followups = [...(scope.state.childFollowups ?? [])]
  let priorAnswer = scope.state.phase === 'idle' && !scope.state.roundRequiresTools ? scope.state.text.trim() : undefined
  for (const { id, message, files, target } of messages) {
    const fromParent = !!ports.subagentTerminalDelivery && target && 'childId' in target
    if (fromParent) {
      followups.push({ id, text: message, createdAt: ports.clock.now(), displayIndex: scope.state.displayTimeline.length,
        round: scope.state.round + 1, ...(priorAnswer && { priorAnswer }) })
      if (priorAnswer) {
        nextContext = await ports.context.appendReminder!(nextContext,
          '上一段答复已保存并将随结果交付。仅处理以下追加指令，补充或更正新增内容，不复述已有正文。')
        priorAnswer = undefined
      }
    }
    nextContext = await ports.context.appendReminder!(nextContext, '【Agent 消息】\n' + message, files, fromParent ? id : undefined)
  }
  for (const { deliveryRunId, ...result } of finals)
    nextContext = await ports.context.appendReminder!(nextContext, `【子任务结果】\n${formatReceiptFields(agentFields({ ...result, ...(deliveryRunId && { run_id: deliveryRunId }) }))}`)
  if (steered.length) {
    nextContext = await ports.context.appendSteeredInput!(nextContext, steered, controller.signal)
    await checkCancellation()
  }
  let displayTimeline = scope.state.displayTimeline
  for (const { deliveryRunId, ...result } of finals) {
    displayTimeline = updateDisplayItem(displayTimeline, {
      kind: 'tool', runId: identity.runId, roundId: `${identity.runId}:${scope.state.round + 1}`,
      toolCallId: `subagent-result:${deliveryRunId ?? result.childId}`, toolName: 'subagent_result',
      toolStatus: result.status === 'failed' ? 'error' : result.status === 'cancelled' ? 'cancelled' : 'success',
      toolResult: projectPersistentToolResult({ ...result, ...(deliveryRunId && { run_id: deliveryRunId }) }, true),
    }, { anchorMessageId: scope.state.anchorMessageId, now: ports.clock.now() })
  }
  mark('append_ms')
  // 空轮次只更新状态和事件，复用已持久化的上下文密文。追加输入时仍原子提交新上下文。
  const changed = steered.length || messages.length || finals.length
  const roundEvent = (await commit({ ...(changed ? { context: nextContext } : {}), displayTimeline, ...(followups.length && { childFollowups: followups }), phase: 'provider', round: scope.state.round + 1, text: '', usage: emptyRunUsage, providerCursor: null, sanitizerCheckpoint: { kind: 'clean' } }, 'round_start', {
    ...(scope.state.persistentUntil && { persistentUntil: scope.state.round === 0 || scope.state.persistentRenewal ? null : scope.state.persistentUntil }),
    ...(finals.length ? { subagentDisplays: displayTimeline.slice(scope.state.displayTimeline.length) } : {}),
    ...(steered.length ? { steered: steered.map(({ key, text }) => ({ key, text })) } : {}),
  }, null, null, finals.map(result => result.deliveryRunId ? `run:${result.deliveryRunId}` : result.childId), messages.map(item => item.id), steered.map(item => item.key)))!
  mark('commit_publish_ms')
  yield roundEvent
  mark('consumer_ms')
  if (roundStarted !== undefined)
    observePhase(identity, 'Agent round preparation', roundStarted, roundEvent.round, 'success', timings)
  scope.providerRecovery = false
  return 'continue'
}
