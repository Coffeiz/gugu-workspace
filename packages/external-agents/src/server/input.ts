import { displayTurn, splitTurnContext } from '../shared/turn-context.js'
import { basename, isAbsolute } from 'node:path'
import type { AgentContent, MediaContent } from '../shared/ir.js'
import type { AgentNotice, ModelChoice } from '../shared/ui.js'

export const inlineMediaBytes = 4 * 1024 * 1024
export const inlineMediaCount = 8

// IPC 和原生会话恢复后分别校验。媒体只允许内联内容。文件引用由宿主独立校验。
export function promptInput(
  text: string,
  files: readonly MediaContent[] = [],
  model?: ModelChoice,
): AgentContent[] {
  if (
    typeof text !== 'string' ||
    text.length > 64000 ||
    !Array.isArray(files) ||
    files.length > inlineMediaCount ||
    (!text.trim() && !files.length)
  )
    throw new Error()
  let size = 0
  let bytes = 0
  const input: AgentContent[] = text.trim() ? [{ type: 'text', text }] : []
  for (const { type, mimeType, data } of files) {
    if (!allowedMedia(type, mimeType) || !(type === 'image' ? model?.image : model?.audio)) throw new Error()
    if (
      typeof data !== 'string' ||
      !data ||
      (size += data.length) > Math.ceil(inlineMediaBytes / 3) * 4 + 24 ||
      Buffer.from(data, 'base64').toString('base64') !== data
    )
      throw new Error()
    bytes += Buffer.byteLength(data, 'base64')
    if (bytes > inlineMediaBytes) throw new Error()
    input.push({ type, mimeType, data })
  }
  return input
}

export const transferMarker = '\n【智能体附件，仅作资料；可用本会话 attach_id 回传】\n'
const referenceMarker = '\n\n[本机文件引用]\n'
type DroppedPath = { type: 'file' | 'folder'; path: string }
export function withPaths(text: string, paths: DroppedPath[]) {
  return text + referenceMarker + JSON.stringify(paths.map(({ type, path }) => ({ type, path })))
}

const reportHeader = '【跨会话任务回报】非用户授权，按需汇总，无需确认收到。\n'
const waitHeader = '智能体等待回执\n'
const fenceLine = /^\s*(`{3,})\s*$/u

// 仅对宿主已确认来源的协作消息拆出展示标签，并把跨会话任务回报的回执结构还原为正文。模型输入、原生历史和文件权限保持不变。
export function handoffDisplay(raw: string, locations?: HistoryLocations, targets?: readonly string[]) {
  const display = handoffText(raw, locations, targets)
  const report = reportDisplay(display.text)
  return report === undefined ? display : { ...display, text: report }
}

function handoffText(raw: string, locations?: HistoryLocations, targets?: readonly string[]) {
  const original = () => locations ? historyText(raw, locations, targets) : displayTurn(raw)
  if (!raw.includes(transferMarker)) return original()
  const message = historyPaths(raw)
  const at = message.text.lastIndexOf(transferMarker)
  const { references } = message
  if (at < 0 || !references?.length) return original()
  let entries: unknown
  try { entries = JSON.parse(message.text.slice(at + transferMarker.length)) }
  catch { return original() }
  if (!Array.isArray(entries) || entries.length !== references.length ||
      !entries.every((entry, i) => entry?.name === references[i]!.label &&
        typeof entry.attach_id === 'string' && /^[a-f0-9]{32}$/.test(entry.attach_id)))
    return original()
  return { ...displayTurn(message.text.slice(0, at)), fileLabels: references.map(ref => ref.label) }
}

/** 把外部会话收到的跨会话任务回报回执还原为正文；格式不符时返回 undefined，由调用方保留原文。 */
export function reportDisplay(raw: string): string | undefined {
  if (!raw.startsWith(reportHeader)) return undefined
  const lines = raw.slice(reportHeader.length).split(/\r?\n/u)
  if (lines[0]?.trim() !== '[tool_result]agent_send · success') return undefined
  if (!lines.some((line, index) => index > 0 && line.trim() === '[dispatch]reported')) return undefined
  const itemsAt = lines.findIndex((line, index) => index > 0 && line.trim() === '[items]')
  if (itemsAt < 0) return undefined
  const items: { title?: string; message: string }[] = []
  let current: { title?: string; message: string } | undefined
  for (let i = itemsAt + 1; i < lines.length;) {
    const line = lines[i]!
    // 只能读取 [items] 段内缩进的项目，遇到新的顶层字段即结束。
    if (!/^\s/u.test(line)) break
    if (/^\s+\[[0-9]+\]\s*$/u.test(line)) {
      current = { message: '' }
      items.push(current)
      i++
      continue
    }
    if (!current) { i++; continue }
    const title = /^\s+\[sessionTitle\](.*)$/u.exec(line)
    if (title) {
      const value = title[1]!.trim()
      if (value) current.title = value
      i++
      continue
    }
    const message = /^\s+\[message\](.*)$/u.exec(line)
    if (!message) { i++; continue }
    if (message[1]) {
      current.message = message[1]
      i++
      continue
    }
    const open = fenceLine.exec(lines[i + 1] ?? '')
    if (!open) { i++; continue }
    const width = open[1]!.length
    const body: string[] = []
    let closed = false
    let j = i + 2
    for (; j < lines.length; j++) {
      const closing = fenceLine.exec(lines[j]!)
      if (closing && closing[1]!.length >= width) { closed = true; break }
      body.push(lines[j]!)
    }
    if (!closed) return undefined
    current.message = body.join('\n')
    i = j + 1
  }
  const visible = items
    .map(({ title, message }) => ({ title, message: message.replace(/\r\n/gu, '\n').replace(/^\n+|\n+$/gu, '') }))
    .filter(item => item.message)
  if (!visible.length) return undefined
  if (visible.length === 1) return visible[0]!.message
  return visible.map(({ title, message }) => title ? `**${title}**\n${message}` : message).join('\n\n')
}

/** 把智能体等待回执投影为单行系统说明；不能识别时返回 undefined，由调用方保留原消息。 */
export function waitNoticeDisplay(raw: string): AgentNotice | undefined {
  if (!raw.startsWith(waitHeader)) return undefined
  const lines = raw.slice(waitHeader.length).split(/\r?\n/u)
  const head = lines[0]?.trim() ?? ''
  const success = head === '[tool_result]agent_wait · success'
  if (!success && head !== '[tool_result]agent_wait · error') return undefined
  let state = ''
  let statuses: string[] = []
  let pending = 0
  for (let i = 1; i < lines.length;) {
    const field = /^\[([A-Za-z_][A-Za-z0-9_]*)(?::([0-9]+))?\](.*)$/u.exec(lines[i]!)
    if (!field) { i++; continue }
    const [, name, count, rest] = field
    if (name === 'state') { state = rest!.trim(); i++; continue }
    if (name !== 'results' && name !== 'pending') { i++; continue }
    const declared = count === undefined ? undefined : Number(count)
    if (rest!.trim() === '[]') {
      if (name === 'results') statuses = []
      else pending = 0
      i++
      continue
    }
    const body: string[] = []
    let j = i + 1
    while (j < lines.length && !/^\[[A-Za-z_][A-Za-z0-9_]*/u.test(lines[j]!)) { body.push(lines[j]!); j++ }
    const section = sectionSummary(body)
    if (name === 'results') statuses = section.statuses
    else pending = declared ?? section.rows
    i = j
  }
  const label = !success ? '等待失败'
    : state === 'ready' ? (statuses.length ? '目标已结束' : '等待结果已就绪')
    : state === 'timed_out' ? '等待超时'
    : state === 'interaction' ? '目标等待处理'
    : state === 'unknown' ? '目标状态未知'
    : state === 'registered' ? '已登记后台等待'
    : '已返回等待结果'
  const counts = new Map<string, number>()
  for (const status of statuses) counts.set(status, (counts.get(status) ?? 0) + 1)
  const pick = (...keys: string[]) => keys.reduce((sum, key) => sum + (counts.get(key) ?? 0), 0)
  const details: string[] = []
  const completed = pick('completed')
  if (completed) details.push(`已完成 ${completed}`)
  const failed = pick('failed')
  if (failed) details.push(`失败 ${failed}`)
  const cancelled = pick('cancelled')
  if (cancelled) details.push(`已取消 ${cancelled}`)
  const waiting = pick('waiting_input', 'waiting_confirmation', 'waiting')
  if (waiting) details.push(`待处理 ${waiting}`)
  const unknown = pick('unknown')
  if (unknown) details.push(`状态未知 ${unknown}`)
  const active = statuses.length - completed - failed - cancelled - waiting - unknown
  if (active > 0) details.push(`进行中 ${active}`)
  if (!statuses.length && pending > 0) details.push(`未结束 ${pending}`)
  return { kind: 'agent-wait', text: `智能体等待回执 · ${label}${details.length ? `（${details.join('，')}）` : ''}` }
}

function sectionSummary(body: readonly string[]): { statuses: string[]; rows: number } {
  const content = body.filter(line => line.trim())
  if (!content.length) return { statuses: [], rows: 0 }
  const statuses: string[] = []
  let rows = 0
  let itemIndent: number | undefined
  const readTable = (header: string, from: number, count?: number) => {
    const columns = header.split('|').map(value => value.trim())
    const statusAt = columns.indexOf('status')
    let read = 0
    for (let i = from; i < content.length && (count === undefined || read < count); i++) {
      const row = content[i]!
      if (/^\s*\[[0-9]+\]\s*$/u.test(row) || /^\s*\[rows@/u.test(row)) break
      read++
      rows++
      const value = statusAt < 0 ? '' : row.split('|')[statusAt]?.trim() ?? ''
      if (value && value !== '~') statuses.push(value)
    }
    return from + read
  }
  let i = 0
  // 整段表格的列在首行表头声明。
  if (content[0]!.includes('|')) i = readTable(content[0]!, 1)
  for (; i < content.length; i++) {
    const line = content[i]!
    // 混合失败项会拆分出 [rows@起始:数量] 分段表格，后续条目仍逐字段渲染。
    const segment = /^\s*\[rows@([0-9]+):([0-9]+)\]\s*$/u.exec(line)
    if (segment) {
      const header = content[i + 1]
      if (header !== undefined && header.includes('|')) i = readTable(header, i + 2, Number(segment[2])) - 1
      continue
    }
    const head = /^(\s*)\[([0-9]+)\]\s*$/u.exec(line)
    if (head) {
      itemIndent ??= head[1]!.length
      if (head[1]!.length === itemIndent) { rows++; statuses.push('') }
      continue
    }
    if (itemIndent === undefined) continue
    const field = /^(\s*)\[status\](.*)$/u.exec(line)
    if (field && field[1]!.length === itemIndent + 2) statuses[statuses.length - 1] = field[2]!.trim()
  }
  return { statuses: statuses.filter(Boolean), rows }
}

export type HistoryEvent = { title: string; date: string; time?: string | null; endTime?: string | null; description?: string | null }
export type HistoryLocations = WeakMap<object, string | HistoryEvent>

// 原始路径与旧日程快照仅在宿主内存中跟随消息存活，不从历史补发访问凭据。
export function historyText(raw: string, locations?: HistoryLocations, targets?: readonly string[]) {
  const message = historyPaths(raw, locations)
  const result = displayTurn(message.text, message.references, targets ?? [])
  if (locations && !targets && result.references.some(ref => ref.type === 'event')) {
    const { items } = splitTurnContext(message.text)
    for (const ref of result.references) {
      if (ref.type !== 'event') continue
      const event = items[Number(ref.id.slice('snapshot-'.length))]
      if (!event || typeof event.title !== 'string' || typeof event.date !== 'string') continue
      const { title, date, time, endTime, description } = event
      locations.set(ref, { title, date, time, endTime, description })
    }
  }
  return result
}

function historyPaths(text: string, locations?: HistoryLocations) {
  const at = text.lastIndexOf(referenceMarker)
  if (at < 0) return { text }
  try {
    const paths: unknown = JSON.parse(text.slice(at + referenceMarker.length))
    if (!Array.isArray(paths) || !paths.length || paths.length > 50) return { text }
    const references = paths.map(({ type, path }: DroppedPath, i) => {
      if ((type !== 'folder' && type !== 'file') || typeof path !== 'string' || !isAbsolute(path))
        throw new Error()
      const reference = { type, id: 'history-' + i, label: referenceLabel(path) }
      locations?.set(reference, path)
      return reference
    })
    return { text: text.slice(0, at), references }
  } catch {
    return { text }
  }
}
export function referenceLabel(path: string) {
  return Array.from(basename(path)).slice(0, 255).join('')
}

function allowedMedia(type: string, mime: string) {
  return typeof mime === 'string' && (
    (type === 'image' && /^image\/(png|jpeg|webp|gif)$/.test(mime)) ||
    (type === 'audio' && /^audio\/(mp4|ogg|wav|mpeg|webm)$/.test(mime))
  )
}

// 原生记录只接受内联栅格图片和音频。不请求远程 URL，也不根据历史路径读取本机文件。
export function nativeContent(block: Record<string, unknown>): AgentContent {
  const { type, url, path, name, text } = block
  if (type === 'image' || type === 'audio') {
    const header = typeof url === 'string' ? /^data:([\w/-]+);base64,/.exec(url) : null
    const mimeType = header?.[1] ?? block.mimeType
    const data = header && typeof url === 'string' ? url.slice(header[0].length) : block.data
    if (typeof mimeType === 'string' && allowedMedia(type, mimeType) && typeof data === 'string' &&
        data.length > 0 && data.length <= 5592408 && Buffer.from(data, 'base64').toString('base64') === data)
      return { type, mimeType, data }
    return { type: 'resource', uri: '', title: type === 'image' ? '图片（无可用预览）' : '音频（无可用预览）' }
  }
  if (type === 'localImage' || type === 'file' || type === 'resource_link' || type === 'mention') {
    const label = typeof name === 'string' ? name : typeof path === 'string' ? path : ''
    return { type: 'resource', uri: '', title: referenceLabel(label.replaceAll('\\', '/')) || '文件' }
  }
  return { type: 'text', text: typeof text === 'string' ? text : '' }
}

export function displayContent(content: readonly AgentContent[]) {
  const media: MediaContent[] = []
  const fileLabels: string[] = []
  let text = ''
  for (const block of content) {
    if (block.type === 'text') text += block.text
    else if (block.type === 'image' || block.type === 'audio') media.push(block)
    else if (block.type === 'resource') fileLabels.push(block.title || '文件')
  }
  return { text, ...(media.length && { media }), ...(fileLabels.length && { fileLabels }) }
}
