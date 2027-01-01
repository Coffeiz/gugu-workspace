import { AgentRunError } from '../../models.js'
import { decideReply, goalCompleted, stripGoalMarker } from '../lifecycle/transition.js'
import type { ActiveRound, RoundStep } from './round.js'

export async function* decideRound<C>(scope: ActiveRound<C>): RoundStep {
  const { identity, ports, commit, checkCancellation, finish } = scope
  const rawText = ports.sanitizeText(scope.state.text).trim()
  const text = stripGoalMarker(rawText).trim()
  // 后台等待已登记：无正文时静默收尾，避免落入挂起等待分支丢失 background_wait 标记。
  if (!text && scope.state.backgroundWaits?.length) {
    yield await finish('completed', null, '')
    return 'stop'
  }
  if ((scope.state.acceptsSubagentFinals || ports.acceptsAgentInbox) && (scope.state.maxRounds === null || scope.state.round < scope.state.maxRounds)) {
    // 无工具调用且已有回复时允许本轮收尾。显式 agent_wait 在工具阶段处理，迟到的结果留在会话收件箱。
    if (!text && scope.state.acceptsSubagentFinals && await ports.store.hasPendingSubagents?.(identity, scope.state.backgroundSubagentIds)) {
      await checkCancellation()
      yield (await commit({ status: 'waiting', agentInboxWaiting: true }, 'run_waiting'))!
      return 'stop'
    }
    if (scope.state.acceptsSubagentFinals) scope.queuedFinals = await ports.store.readSubagentFinals?.(identity)
    scope.queuedInbox = await ports.store.readAgentInbox?.(identity)
    if (scope.queuedFinals?.length || scope.queuedInbox?.length) {
      await commit({ phase: 'idle' })
      return 'continue'
    }
  }
  if (scope.state.goalMode) {
    if (text) {
      yield (await commit({ roundTexts: [...scope.state.roundTexts, text] }, 'token', { text }))!
      yield (await commit({}, 'round_end', { text }))!
    }
    if (!goalCompleted(rawText)) {
      if (!ports.context.appendReminder)
        throw new AgentRunError('invalid_state', '目标续轮提醒端口缺失')
      const context = await ports.context.appendReminder(scope.state.context, '目标尚未完成。继续执行剩余步骤；只有完整目标全部完成后，才输出内部完成标记。')
      await commit({ context, phase: 'idle' })
      return 'continue'
    }
  }
  if (ports.reply.classify) {
    const facts = await ports.reply.classify(text, scope.state.context, { requiresTools: scope.state.roundRequiresTools })
    const decision = decideReply(scope.state.replyState, facts)
    if (decision.action === 'retry') {
      let context: C = scope.state.context
      if (decision.prompt) {
        if (!ports.context.appendReminder)
          throw new AgentRunError('invalid_state', '回复守卫提醒端口缺失')
        context = await ports.context.appendReminder(context, decision.prompt)
      }
      await commit({ context, phase: 'idle', replyState: decision.state, emptyRetries: decision.state.emptyRetries })
      return 'continue'
    }
    const accepted = decision.visible === 'fallback' ? facts.emptyFallback : decision.visible === 'suppressed' ? '' : text
    if (accepted && (decision.visible === 'fallback' || (scope.state.replyState.guardPending && !scope.state.goalMode))) {
      yield (await commit({ roundTexts: [...scope.state.roundTexts, accepted] }, 'token', { text: accepted }))!
      yield (await commit({}, 'round_end', { text: accepted }))!
    }
    // 普通完成不会改变回复策略，不需要为相同状态单独加锁写入检查点。
    if (decision.state !== scope.state.replyState) await commit({ replyState: decision.state })
    yield await finish('completed', null, accepted)
    return 'stop'
  }
  const decision = text ? await ports.reply.evaluate(text, scope.state.context) : 'retry'
  if (decision === 'accept' || decision === 'silent') {
    yield await finish('completed', null, decision === 'silent' ? '' : text, decision === 'silent')
    return 'stop'
  }
  if (scope.state.emptyRetries >= 2) {
    if (!text) {
      const fallback = '嗯…我这下没太接住，你再说一遍、或者换个说法，我马上跟上～'
      yield (await commit({ roundTexts: [...scope.state.roundTexts, fallback] }, 'token', { text: fallback }))!
      yield (await commit({}, 'round_end', { text: fallback }))!
      yield await finish('completed', null, fallback)
    }
    else
      yield await finish('failed', 'incomplete_reply', '工具结果已返回，但后续回复没有完成，请重试。')
    return 'stop'
  }
  await commit({ phase: 'idle', emptyRetries: scope.state.emptyRetries + 1 })
  return 'continue'
}
