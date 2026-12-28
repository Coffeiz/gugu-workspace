import type { QqTarget } from './sender.js'

export type QqNoticeKind = 'reply' | 'intermediate' | 'tool' | 'compaction'

/** 原始消息 ID 由宿主按会话范围读取，过程通知优先使用被动回复，发送时再检查时效。 */
export function resolveQqNoticeTarget(kind: QqNoticeKind, originalMessageId?: string, receivedAtMs?: number) {
  if (kind === 'compaction') return { mode: 'active' as const }
  if (!originalMessageId?.trim()) return { mode: 'rejected' as const }
  return { mode: 'passive' as const, messageId: originalMessageId,
    ...(kind === 'intermediate' || kind === 'tool' ? { processNotice: { kind, receivedAtMs } } : {}) }
}

const qqPassiveWindowMs = 60 * 60_000
const minute = 60_000
const activeLimit = 20
// 同一关系的主动消息共享窗口。为合并回执、交互与最终正文各留一个位置。
const toolThreshold = activeLimit - 3
type Batch = { last: number; labels: Map<string, number>; extra: number }

export function createQqNoticePolicy() {
  const exhausted = new Map<string, number>()
  const windows = new Map<string, { time: number }[]>()
  const batches = new Map<string, Batch>()
  let sweepAt = 0
  const keyOf = (target: QqTarget) => JSON.stringify([target.chatType, target.id, target.messageId])

  function sweep(now: number) {
    if (now < sweepAt) return
    for (const [key, times] of windows) if (!times.length || now - times[times.length - 1]!.time >= minute) windows.delete(key)
    for (const [key, batch] of batches) if (now - batch.last >= qqPassiveWindowMs) batches.delete(key)
    for (const [key, expiry] of exhausted) if (now >= expiry) exhausted.delete(key)
    sweepAt = now + minute
  }

  function markExhausted(target: QqTarget) {
    const received = target.processNotice?.receivedAtMs
    if (received && target.messageId) exhausted.set(keyOf(target), received + qqPassiveWindowMs)
  }

  function prepare(target: QqTarget, text: string) {
    const now = Date.now()
    const received = target.processNotice?.receivedAtMs
    if (!target.messageId?.trim() || !received || !Number.isSafeInteger(received)
      || received < 0 || received > now || !text.trim()) return null
    sweep(now)
    if (now - received >= qqPassiveWindowMs || (exhausted.get(keyOf(target)) ?? 0) > now)
      return { ...target, messageId: undefined, processNotice: undefined }
    return target
  }

  function usage(target: QqTarget) {
    const now = Date.now()
    sweep(now)
    const key = target.chatType + ':' + target.id
    const times = windows.get(key) ?? []
    while (times.length && now - times[0]!.time >= minute) times.shift()
    windows.set(key, times)
    return times
  }

  // 发送前同步占位，防止并发穿透。仅明确未发送时释放，结果未知时保守计入。
  function reserve(target: QqTarget) {
    if (target.messageId) return
    const times = usage(target)
    const entry = { time: Date.now() }
    times.push(entry)
    return () => {
      const index = times.indexOf(entry)
      if (index >= 0) times.splice(index, 1)
    }
  }

  function merge(target: QqTarget, label: string) {
    const key = keyOf(target)
    const batch = batches.get(key) ?? { last: 0, labels: new Map<string, number>(), extra: 0 }
    batch.last = Date.now()
    // 仅保存已清洗的短回执，限制长任务的摘要长度。
    if (label.length <= 100 && (batch.labels.has(label) || batch.labels.size < 10))
      batch.labels.set(label, (batch.labels.get(label) ?? 0) + 1)
    else batch.extra++
    batches.set(key, batch)
  }

  function take(target: QqTarget) {
    const key = keyOf(target)
    const batch = batches.get(key)
    if (!batch) return ''
    batches.delete(key)
    const lines = Array.from(batch.labels, ([label, count]) => count > 1 ? label + ' ×' + count : label)
    if (batch.extra) lines.push('… +' + batch.extra)
    return lines.join('\n')
  }

  function toolText(original: QqTarget, actual: QqTarget, text: string) {
    if (original.processNotice?.kind !== 'tool') return text
    if (!actual.messageId && usage(actual).length >= toolThreshold) {
      merge(original, text)
      return null
    }
    const summary = take(original)
    return summary ? summary + '\n' + text : text
  }

  function summary(target: QqTarget) {
    if (!target.messageId || !batches.has(keyOf(target)) || usage(target).length >= activeLimit) return ''
    return take(target)
  }
  return { prepare, markExhausted, reserve, toolText, summary }
}
