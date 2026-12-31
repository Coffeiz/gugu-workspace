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

/**
 * 中间助手消息白名单：
 * - 包含围栏代码块（```），覆盖 Mermaid、智能界面（smart_view / gugu-view）和代码块；
 * - 或非空行数 > 2（覆盖表格、多条列表和多段报告）。
 * 行内代码（`...`）不计入白名单，避免单行过程思考因带文件名/命令而留在折叠抽屉外。
 */
export function shouldKeepAssistantVisible(text?: string, html?: string): boolean {
  const raw = text?.trim()
  if (raw) {
    if (/(^|\n)[ \t]*```/u.test(raw)) return true
    const nonEmptyLines = raw.split(/\r?\n/u).filter(line => line.trim().length > 0)
    if (nonEmptyLines.length > 2) return true
  }
  if (html?.trim() && /<(pre|table)\b/iu.test(html)) return true
  return false
}

/**
 * 白名单不收纳策略：
 * - 回合内始终保持可见：`user`（触发消息）、末尾连续的已确认 `assistant` 正文回复（含后台任务收尾确认或分段回复）、`member`（智能体间消息）、`interaction`（确认/审批卡），以及 `keepVisible`（生成的图片、查看的图片、发送的文件附件，或含围栏代码块／超过 2 行非空内容的中间助手报告）。
 * - 其余内容（普通工具组、中间助手文本、上下文压缩提示、系统过程提示及未来新增的内部步骤）在回合有已确认最终回复时统一收纳进「工作了 xx」。
 * - 若该轮仍在执行、流式输出中、存在待确认（waiting）或没有已确认最终回复，保持原始展开布局。
 */
export function planTurnWorkSummaries(
  rows: readonly TurnSummaryCandidate[],
  options: { active?: boolean } = {},
): TurnWorkSummaryPlan[] {
  const plans: TurnWorkSummaryPlan[] = []
  let turnStart: { key: string; timestamp?: string } | undefined
  const segments: Array<{ startIndex: number; endIndex: number; lastIsFinal: boolean }> = []
  let segmentStart: number | undefined
  let segmentIndices: number[] = []
  let broken = false

  const closeSegment = () => {
    if (segmentStart !== undefined && segmentIndices.length) {
      segments.push({ startIndex: segmentStart, endIndex: segmentIndices.at(-1)!, lastIsFinal: false })
    }
    segmentStart = undefined
    segmentIndices = []
  }

  const reset = () => {
    turnStart = undefined
    segments.length = 0
    segmentStart = undefined
    segmentIndices = []
    broken = false
  }

  const flushIfComplete = (isLastTurn: boolean, steeredBy?: { index: number; timestamp?: string }) => {
    if (!turnStart || broken) return
    if (steeredBy) {
      closeSegment()
      if (!segments.length) return
      const lastRow = rows[segments.at(-1)!.endIndex]
      const endIso = lastRow?.endTimestamp ?? lastRow?.timestamp ?? steeredBy.timestamp
      const elapsedMs = computeTurnElapsedMs(turnStart.timestamp, endIso)
      for (const [idx, seg] of segments.entries()) {
        plans.push({
          key: idx === 0 ? turnStart.key : `${turnStart.key}:${idx}`,
          startIndex: seg.startIndex,
          endIndex: seg.endIndex,
          finalIndex: steeredBy.index,
          elapsedMs,
        })
      }
      return
    }
    if (isLastTurn && options.active) return
    if (segmentIndices.length) {
      const lastIdx = segmentIndices.at(-1)!
      const finalRow = rows[lastIdx]
      // 只有整轮最后一条确实是已确认的助手正文回复（非工具、非流式、非中断）时，才执行本轮折叠。
      if (!finalRow || finalRow.role !== 'assistant' || !finalRow.hasText || finalRow.streaming || finalRow.interrupted) {
        return
      }
      // 末尾连续的已确认助手正文全部保留可见（例如后台任务收尾确认或分段回复）。
      let firstFinalPos = segmentIndices.length - 1
      while (firstFinalPos > 0) {
        const prev = rows[segmentIndices[firstFinalPos - 1]!]
        if (!prev || prev.role !== 'assistant' || !prev.hasText || prev.streaming || prev.interrupted) break
        firstFinalPos -= 1
      }
      const firstFinalIdx = segmentIndices[firstFinalPos]!
      const elapsedMs = computeTurnElapsedMs(turnStart.timestamp, finalRow.endTimestamp ?? finalRow.timestamp)
      // 前序分段（确认卡之前）全部折叠
      const allSegs: Array<{ startIndex: number; endIndex: number }> = []
      for (const seg of segments) {
        allSegs.push({ startIndex: seg.startIndex, endIndex: seg.endIndex })
      }
      // 末尾连续回复之前的中间步骤也折叠；中间标记了 keepVisible 的助手报告同样保留在折叠区外。
      if (firstFinalPos >= 1) {
        let rangeStart: number | undefined
        for (let pos = 0; pos < firstFinalPos; pos++) {
          const rowIndex = segmentIndices[pos]!
          const candidate = rows[rowIndex]
          if (candidate?.role === 'assistant' && candidate.keepVisible) {
            if (rangeStart !== undefined) {
              allSegs.push({ startIndex: rangeStart, endIndex: segmentIndices[pos - 1]! })
              rangeStart = undefined
            }
            continue
          }
          if (rangeStart === undefined) rangeStart = rowIndex
        }
        if (rangeStart !== undefined) {
          allSegs.push({ startIndex: rangeStart, endIndex: segmentIndices[firstFinalPos - 1]! })
        }
      }
      for (const [idx, seg] of allSegs.entries()) {
        plans.push({
          key: idx === 0 ? turnStart.key : `${turnStart.key}:${idx}`,
          startIndex: seg.startIndex,
          endIndex: seg.endIndex,
          finalIndex: firstFinalIdx,
          elapsedMs,
        })
      }
    }
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    if (row.role === 'user') {
      flushIfComplete(false, row.isSteer ? { index: i, timestamp: row.timestamp } : undefined)
      reset()
      if (row.interrupted) {
        broken = true
        continue
      }
      turnStart = { key: row.key, timestamp: row.timestamp }
      continue
    }

    if (!turnStart) continue

    if (row.role === 'interaction' || row.role === 'member' || (row.keepVisible && row.role !== 'assistant')) {
      // 白名单：未完成的确认卡与问答交互（ask_user 等）、智能体间消息以及媒体/文件产物始终保留可见；其前后的内部步骤各自折叠。
      // 中间助手报告（role === 'assistant' 且 keepVisible）先留在 segmentIndices 里，避免它恰好是末尾最终回复时误吞整轮折叠条件。
      closeSegment()
      continue
    }

    if (row.streaming || (row.role === 'tool' && row.interrupted)) {
      broken = true
      continue
    }

    if (row.role === 'assistant' && !row.hasText && !row.hasFiles && !row.hasTools) continue
    if (segmentStart === undefined) segmentStart = i
    segmentIndices.push(i)
  }

  flushIfComplete(true)
  return plans
}
