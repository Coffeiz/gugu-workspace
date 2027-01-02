import { marked } from 'marked'
import type { ChatMessage } from '../../chatTypes'
import { isSteeredMessage } from '../../queue/steeredMessage'
import { scanChatMarkdownFences } from '../markdown'
import type { TurnArtifactRow } from './turnArtifacts'
import { formatToolDuration } from './toolActivity'

export interface TurnSummaryCandidate {
  key: string
  role: 'user' | 'assistant' | 'tool' | 'interaction' | 'member' | 'system' | 'context_compacted'
  hasText?: boolean
  hasTools?: boolean
  hasFiles?: boolean
  streaming?: boolean
  interrupted?: boolean
  isHandoff?: boolean
  isSteer?: boolean
  keepVisible?: boolean
  timestamp?: string
  endTimestamp?: string
}

/**
 * 将投影后的聊天行归类为回合折叠角色：
 * - 智能体间消息与子智能体产出（`agentMessage` / `subagentOutput`）保持 `member` 白名单，留在当前回合内不重置起点；
 * - 群聊其他成员消息（`msg.role === 'member'` 且无上述标记）是真实触发新回合的发言，归为 `user`。
 */
export function resolveTurnSummaryRole(input: {
  hasToolGroup: boolean
  msgRole: string
  agentMessage?: boolean
  subagentOutput?: boolean
  resolvedConfirm?: boolean
}): TurnSummaryCandidate['role'] {
  if (input.hasToolGroup) return 'tool'
  if (input.msgRole === 'user') return 'user'
  if (input.agentMessage || input.subagentOutput) return 'member'
  if (input.msgRole === 'member') return 'user'
  if (input.msgRole === 'ai') return 'assistant'
  if (input.msgRole === 'interaction') return input.resolvedConfirm ? 'system' : 'interaction'
  if (input.msgRole === 'context_compacted') return 'context_compacted'
  return 'system'
}

export interface TurnWorkSummaryPlan {
  /** 唯一标识（取该轮 user 行的 key，避免新消息插入后索引变化导致展开态错位）。 */
  key: string
  /** 中间过程起始行索引（含）。 */
  startIndex: number
  /** 中间过程结束行索引（含，紧邻最终回复之前）。 */
  endIndex: number
  /** 最终回复行索引。 */
  finalIndex: number
  /** 从用户发出消息到最终回复输出截止的耗时（ms）；缺失或倒挂时为 undefined。 */
  elapsedMs?: number
}

export function computeTurnElapsedMs(startIso?: string, endIso?: string): number | undefined {
  if (!startIso || !endIso) return undefined
  const start = Date.parse(startIso)
  const end = Date.parse(endIso)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined
  return end - start
}

export function formatTurnWorkedLabel(elapsedMs?: number): string {
  const duration = formatToolDuration(elapsedMs)
  return duration ? `工作了 ${duration}` : '工作过程'
}

// 只保留显式导航，避免把搜索过程的裸网址、行内代码或图片语法当成链接。
export function shouldKeepAssistantVisible(text?: string, html?: string): boolean {
  const raw = text?.trim()
  if (raw) {
    const lines = raw.split(/\r?\n/u)
    if (lines.filter(line => line.trim()).length > 2 || scanChatMarkdownFences(lines).hasFence) return true
    if (raw.includes('[') && raw.includes(']')) {
      let navigation = false
      marked.walkTokens(marked.lexer(raw), token => {
        if (token.type === 'link' && token.raw.startsWith('[') && /^https?:\/\//i.test(token.href)) navigation = true
      })
      if (navigation) return true
    }
  }
  return Boolean(html && /<(pre|table)\b|\bclass=["'][^"']*\bchat-smart-view\b/iu.test(html))
}

function isInterruptedOutcome(outcome?: ChatMessage['runOutcome']) {
  if (!outcome) return false
  return Boolean(outcome.errorCode || outcome.status === 'failed' || outcome.status === 'interrupted' || outcome.status === 'unknown')
}
export function planChatWorkSummaries(rows: readonly TurnArtifactRow[], active: boolean) {
  const candidates: TurnSummaryCandidate[] = rows.map((row, idx) => {
    const msg = row.msg
    const resolvedConfirm = msg.role === 'interaction'
      && msg.interaction?.kind === 'confirm'
      && Boolean(msg.interaction.resolved || msg.interaction.expired)
    const role = resolveTurnSummaryRole({
      hasToolGroup: Boolean(row.tools),
      msgRole: msg.role,
      agentMessage: Boolean(msg.agentMessage),
      subagentOutput: Boolean(msg.subagentOutput),
      resolvedConfirm,
    })
    // 正在输出的助手行使本轮不可折叠，不订阅每个正文增量。终态再按完整内容判定。
    if (role === 'assistant' && msg.streaming)
      return { key: String(msg.id ?? msg.dbId ?? idx), role, streaming: true }
    const toolInterrupted = Boolean(row.tools?.some(t => t.toolStatus === 'waiting'))
    return {
      key: String(msg.id ?? msg.dbId ?? idx),
      role,
      isSteer: isSteeredMessage(msg),
      hasText: Boolean(msg.text?.trim() || msg.html?.trim()),
      hasTools: Boolean(row.tools?.length),
      hasFiles: Boolean(msg.files?.length),
      keepVisible: role === 'assistant' && (Boolean(msg.linkButtons?.buttons.length) || shouldKeepAssistantVisible(msg.text, msg.html)),
      streaming: Boolean(msg.streaming),
      interrupted: isInterruptedOutcome(msg.runOutcome) || toolInterrupted,
      timestamp: msg._createdAt,
      endTimestamp: msg._updatedAt ?? msg._createdAt,
    }
  })
  return planTurnWorkSummaries(candidates, { active })
}

// 先确定最终回复或引导消息的边界，再对整个范围统一分段。交互卡前后使用相同的保留规则。
export function planTurnWorkSummaries(
  rows: readonly TurnSummaryCandidate[],
  options: { active?: boolean } = {},
): TurnWorkSummaryPlan[] {
  const plans: TurnWorkSummaryPlan[] = []
  let start = -1
  let last = -1
  let firstFinal = -1
  let broken = false

  function flush(steerIndex?: number) {
    if (start < 0 || broken || last < 0) return
    const finalIndex = steerIndex ?? firstFinal
    if (finalIndex < 0) return
    const user = rows[start]!
    const end = rows[last]!
    let boundaryStart = user.timestamp
    let segment = 0
    let from = -1
    for (let i = start + 1; i <= finalIndex; i++) {
      const row = rows[i]!
      if (i < finalIndex && row.role !== 'interaction' && row.role !== 'member' && !row.keepVisible) {
        if (from < 0) from = i
        continue
      }
      const boundaryEnd = row.endTimestamp ?? row.timestamp
      if (from < 0) {
        boundaryStart = boundaryEnd ?? boundaryStart
        continue
      }
      const segmentEnd = i === finalIndex
        ? (end.endTimestamp ?? end.timestamp ?? row.timestamp)
        : (boundaryEnd ?? rows[i - 1]?.endTimestamp ?? rows[i - 1]?.timestamp)
      const elapsedMs = computeTurnElapsedMs(boundaryStart, segmentEnd)
      plans.push({
        key: segment === 0 ? user.key : `${user.key}:${segment}`,
        startIndex: from, endIndex: i - 1, finalIndex, elapsedMs,
      })
      segment++
      from = -1
      boundaryStart = segmentEnd
    }
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    if (row.role === 'user') {
      flush(row.isSteer ? i : undefined)
      start = i
      last = firstFinal = -1
      broken = Boolean(row.interrupted)
      continue
    }
    if (start < 0) continue
    if (row.streaming || (row.role === 'tool' && row.interrupted)) broken = true
    if (row.role === 'assistant' && !row.hasText && !row.hasFiles && !row.hasTools && !row.keepVisible) continue
    last = i
    if (row.role === 'assistant' && row.hasText && !row.interrupted) {
      if (firstFinal < 0) firstFinal = i
    } else {
      firstFinal = -1
    }
  }
  if (!options.active) flush()
  return plans
}
