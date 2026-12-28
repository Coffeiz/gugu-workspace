import { displayTurn } from '../shared/turn-context.js'
import { basename, isAbsolute } from 'node:path'
import type { AgentContent, MediaContent } from '../shared/ir.js'
import type { ModelChoice } from '../shared/ui.js'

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
    files.length > 8 ||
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
      (size += data.length) > Math.ceil((4 * 1024 * 1024) / 3) * 4 + 24 ||
      Buffer.from(data, 'base64').toString('base64') !== data
    )
      throw new Error()
    bytes += Buffer.byteLength(data, 'base64')
    if (bytes > 4 * 1024 * 1024) throw new Error()
    input.push({ type, mimeType, data })
  }
  return input
}

const referenceMarker = '\n\n[本机文件引用]\n'
type DroppedPath = { type: 'file' | 'folder'; path: string }
export function withPaths(text: string, paths: DroppedPath[]) {
  return text + referenceMarker + JSON.stringify(paths.map(({ type, path }) => ({ type, path })))
}

// 历史来自外部进程，只恢复标签，不能凭历史里的路径补发文件访问凭据。
export function historyText(raw: string) {
  const message = historyPaths(raw)
  return displayTurn(message.text, message.references)
}

function historyPaths(text: string) {
  const at = text.lastIndexOf(referenceMarker)
  if (at < 0) return { text }
  try {
    const paths: unknown = JSON.parse(text.slice(at + referenceMarker.length))
    if (!Array.isArray(paths) || !paths.length || paths.length > 50) return { text }
    const references = paths.map(({ type, path }: DroppedPath, i) => {
      if ((type !== 'folder' && type !== 'file') || typeof path !== 'string' || !isAbsolute(path))
        throw new Error()
      return { type, id: 'history-' + i, label: referenceLabel(path) }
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
