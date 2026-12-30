import { displayTurn, splitTurnContext } from '../shared/turn-context.js'
import { basename, isAbsolute } from 'node:path'
import type { AgentContent, MediaContent } from '../shared/ir.js'
import type { ModelChoice } from '../shared/ui.js'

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

// 仅对宿主已确认来源的协作消息拆出展示标签。模型输入、原生历史和文件权限保持不变。
export function handoffDisplay(raw: string, locations?: HistoryLocations, targets?: readonly string[]) {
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
