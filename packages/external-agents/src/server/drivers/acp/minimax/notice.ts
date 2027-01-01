import type { AgentNotice } from '../../../../shared/ui.js'

const backgroundTaskPattern = /Background task [“"]([^”"\n]+)[”"]\s*[:：]\s*([A-Za-z_-]+)\./uy
const backgroundTaskStatus: Readonly<Record<string, string>> = {
  succeeded: '已完成', failed: '失败', cancelled: '已取消', canceled: '已取消',
  stopped: '已停止', timeout: '已超时', timed_out: '已超时', error: '出错',
}

/** 把 MiniMax Code 原生写入历史的后台任务完成通知投影为单行系统说明；不是完整通知格式时返回 undefined。 */
export function backgroundTaskNotice(raw: string): AgentNotice | undefined {
  const text = raw.trim()
  if (!text) return undefined
  const parts: string[] = []
  let at = 0
  while (at < text.length) {
    while (at < text.length && /\s/u.test(text[at]!)) at++
    if (at >= text.length) break
    backgroundTaskPattern.lastIndex = at
    const match = backgroundTaskPattern.exec(text)
    if (!match) return undefined
    const status = match[2]!.toLowerCase()
    parts.push(`后台任务“${match[1]!}”${backgroundTaskStatus[status] ?? match[2]!}`)
    at = backgroundTaskPattern.lastIndex
  }
  return parts.length ? { kind: 'background-task', text: parts.join('；') } : undefined
}
