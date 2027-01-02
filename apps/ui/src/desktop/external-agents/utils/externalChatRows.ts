import { describeShellActivity, shellOperationDescription } from '@gugu/agent/shell-activity'
import { shellActivityLabel, toolLabelLocale, toolNames } from '@gugu/agent/sessions/tool-labels'
import { getLocale } from '@/i18n'
import { splitChatMessageQuotes } from '@/components/common/chat/messages/cards/chatDocText'
import { displayTime } from '@/components/common/chat/messages/messageDisplay'
import { renderChatMd } from '@/components/common/chat/messages/markdown'
import { projectChatRows } from '@/components/common/chat/messages/tools/toolActivity'
import type { ChatFile, ChatMessage } from '@/components/common/chat/chatTypes'
import type { ExternalMessage, ExternalToolCard } from '../types'
import { decorateLocalLinks } from './localFileLinks'
import { local } from './locale'

const IMAGE_PATH_EXT = /\.(png|jpe?g|gif|webp|bmp|avif)$/iu

/** 识别外部 agent 的看图工具并提取单行文件路径。 */
function externalImagePath(tool: ExternalToolCard): string | undefined {
  const isImageAction = tool.action === 'image' || tool.title === 'imageView'
  const isReadAction = tool.action === 'read' || (tool.toolName ?? tool.title) === 'read_file' || tool.toolName === 'read'
  if (!isImageAction && !isReadAction) return
  const raw = tool.input?.trim().replace(/^(['"])(.*)\1$/u, '$2').trim()
  if (!raw || /[\r\n]/u.test(raw)) return
  if (isImageAction || IMAGE_PATH_EXT.test(raw)) return raw
}

/** 识别外部 agent 的生图工具（含咕咕 MCP generate_image）并提取输出图片路径。 */
function externalGeneratedImagePath(tool: ExternalToolCard): string | undefined {
  const isMcpGen = tool.serverName === 'gugu' && tool.businessToolName === 'generate_image'
  const isNativeGen = !tool.serverName && (tool.action === 'generate_image' || tool.title === 'imageGeneration')
  if (!isMcpGen && !isNativeGen) return
  const summary = tool.summary?.trim()
  if (!summary) return
  const tagged = /^\[value\](.+)$/mu.exec(summary)?.[1]?.trim()
  const raw = (tagged ?? summary).replace(/^(['"])(.*)\1$/u, '$2').trim()
  if (!raw || /[\r\n]/u.test(raw)) return
  if (IMAGE_PATH_EXT.test(raw)) return raw
}

export function externalViewedImagePaths(messages: readonly ExternalMessage[]): string[] {
  const paths = new Set<string>()
  for (const msg of messages) {
    for (const tool of msg.tools ?? []) {
      if (tool.status !== 'completed') continue
      const path = externalImagePath(tool) ?? externalGeneratedImagePath(tool)
      if (path) paths.add(path)
    }
  }
  return [...paths]
}

function externalViewedImage(
  tool: ExternalToolCard,
  path: string,
  imageRefs?: ReadonlyMap<string, string>,
  imageThumbs?: ReadonlyMap<string, string>,
): (ChatFile & { reference?: string }) | undefined {
  if (tool.status !== 'completed') return
  const name = path.split(/[\\/]/u).pop() || path
  const extMatch = /\.([a-z0-9]+)$/iu.exec(name)
  const ext = extMatch ? extMatch[1]!.toLowerCase().replace(/^jpeg$/u, 'jpg') : undefined
  const reference = imageRefs?.get(path)
  const _thumbUrl = imageThumbs?.get(path)
  return {
    kind: 'image',
    file_path: path,
    name,
    ext,
    reference,
    _thumbUrl,
  }
}

function externalToolLabel(tool: ExternalToolCard, isCommand: boolean) {
  const locale = toolLabelLocale(getLocale())
  const names = toolNames[locale]
  if (tool.serverName && tool.toolName) {
    if (tool.serverName !== 'gugu') return tool.serverName + ' · ' + tool.toolName
    const key = tool.toolName === 'gugu_search_tools' ? 'search_tools' : tool.businessToolName
    const name = key && Object.hasOwn(names, key) ? names[key] : tool.toolName
    return local('咕咕 MCP', 'Gugu MCP', 'Gugu MCP') + ' · ' + name
  }
  if (isCommand) {
    const description = shellOperationDescription({ description: tool.description })
    if (description) return description
    // 旧会话只存了原始命令，剥离常见的登录 Shell 包装后复用咕咕的命令识别。
    const command = tool.input?.replace(/^(?:\/\S+\/)?(?:zsh|bash|sh) -l?c (['"])(.*)\1$/su, '$2')
    const parsed = describeShellActivity({ command })
    const activity = tool.commandAction && tool.commandAction !== 'command' && parsed?.action !== tool.commandAction
      ? { action: tool.commandAction } : parsed
    return shellActivityLabel(activity, locale, true) ?? names.shell
  }
  switch (tool.action) {
    case 'read': return names.shell_read
    case 'edit': return names.edit_file
    case 'delete': return local('删除', 'Delete', '削除')
    case 'search': return names.shell_search
    case 'fetch': return names.web_search
    case 'image': return names.view_media
    case 'generate_image': return names.generate_image
  }
  if ((tool.toolName ?? tool.title) === 'read_file') return names.shell_read
  switch (tool.title) {
    case 'fileChange': return names.edit_file
    case 'webSearch': return names.web_search
    case 'imageView': return names.view_media
    case 'imageGeneration': return names.generate_image
  }
  return tool.nativeTitle || tool.toolName || tool.title || undefined
}

function toolMessage(
  tool: ExternalToolCard,
  id: number,
  imageRefs?: ReadonlyMap<string, string>,
  imageThumbs?: ReadonlyMap<string, string>,
): ChatMessage {
  const isCommand = !tool.serverName && (tool.action === 'execute' || !!tool.commandAction || ['commandExecution', 'run_command', 'shell'].includes(tool.title))
  let parsedInput: Record<string, unknown> | undefined
  if (typeof tool.input === 'string' && tool.input.trim().startsWith('{')) {
    try {
      const value = JSON.parse(tool.input) as unknown
      if (value && typeof value === 'object' && !Array.isArray(value)) parsedInput = value as Record<string, unknown>
    } catch { /* 非 JSON 输入保持原样。 */ }
  }
  const inputToolName = typeof parsedInput?.tool_name === 'string' ? parsedInput.tool_name
    : typeof parsedInput?.name === 'string' ? parsedInput.name : undefined
  const isGenImage = (tool.serverName === 'gugu' && (tool.businessToolName === 'generate_image' || inputToolName === 'generate_image'))
    || (!tool.serverName && (tool.action === 'generate_image' || tool.title === 'imageGeneration'))
  const toolInput = isGenImage && parsedInput && parsedInput.arguments && typeof parsedInput.arguments === 'object'
    ? parsedInput.arguments
    : isGenImage && parsedInput ? parsedInput : tool.input
  const isSendTool = tool.serverName === 'gugu' && (tool.businessToolName === 'send_file' || tool.businessToolName === 'send_item')
  const imagePath = !tool.serverName && !isCommand ? externalImagePath(tool) : undefined
  const generatedPath = isGenImage ? externalGeneratedImagePath(tool) : undefined
  const artifactImagePath = generatedPath ?? imagePath
  const label = externalToolLabel(tool, isCommand)
  const startedMs = tool.startedAt ? Date.parse(tool.startedAt) : NaN
  const updatedMs = tool.updatedAt ? Date.parse(tool.updatedAt) : NaN
  const fallbackDurationMs = tool.status !== 'running' && Number.isFinite(startedMs) && Number.isFinite(updatedMs) && updatedMs > startedMs
    ? updatedMs - startedMs
    : undefined
  return {
    id,
    role: 'tool',
    text: tool.summary ?? '',
    html: '',
    time: '',
    toolCallId: String(id),
    toolName: isCommand
      ? 'shell'
      : isGenImage
        ? 'generate_image'
        : isSendTool
          ? tool.businessToolName
          : imagePath
            ? 'view_media'
            : tool.toolName ?? tool.title,
    toolNativeDetails: [...new Set([tool.toolName && (tool.serverName ? tool.serverName + ' · ' : '') + tool.toolName, tool.businessToolName, tool.nativeTitle,
      shellOperationDescription({ description: tool.description })].filter(Boolean))].join(' · ') || undefined,
    toolLabelOverride: isCommand ? undefined : label,
    shellDescription: isCommand ? label : undefined,
    toolInput,
    toolDurationMs: tool.durationMs ?? fallbackDurationMs,
    toolStartedAt: tool.status === 'running' ? tool.startedAt : undefined,
    _createdAt: tool.startedAt,
    _updatedAt: tool.updatedAt,
    toolStatus: tool.status === 'completed' ? 'success' : tool.status === 'failed' ? 'error' : tool.status,
    viewedImage: artifactImagePath ? externalViewedImage(tool, artifactImagePath, imageRefs, imageThumbs) : undefined,
    toolResult:
      tool.summary ??
      (tool.status === 'running' ? undefined : local('未返回输出', 'No output returned', '出力なし')),
  }
}

// 文本附件由输入框按文件名分段传给原生客户端，保留原文用于复制和引用。
function splitFiles(text: string) {
  const sections = text.split(/(?:^|\n\n)\[([^\r\n/\\]{1,255}\.(?:txt|md|json|csv))\]\n/gi)
  const files: { name: string; content: string }[] = []
  if (sections.length > 17) return { body: text, files }
  for (let i = 1; i < sections.length; i += 2) files.push({ name: sections[i]!, content: sections[i + 1]! })
  return { body: sections[0]!, files }
}

// 原生历史可能同时返回资源名称和行内引用。每个文件引用只抵消一个同名标签。
function dedupeFileLabels(msg: ExternalMessage): readonly string[] {
  const { role, fileLabels = [], references = [] } = msg
  if (role !== 'user' || !references.length) return fileLabels
  const labels = [...fileLabels]
  for (const reference of references) {
    if (reference.type !== 'file' && reference.type !== 'folder') continue
    const index = labels.indexOf(reference.label)
    if (index >= 0) labels.splice(index, 1)
  }
  return labels
}

function externalMessageFiles(msg: ExternalMessage, textFiles: { name: string; content: string }[]): ChatFile[] {
  const files: ChatFile[] = []
  for (const [idx, m] of (msg.media ?? []).entries()) {
    files.push({
      kind: m.type,
      mime: m.mimeType,
      name: m.type === 'image' ? `image-${idx + 1}` : `audio-${idx + 1}`,
      _thumbUrl: m.type === 'image' ? `data:${m.mimeType};base64,${m.data}` : undefined,
    })
  }
  for (const label of dedupeFileLabels(msg)) {
    const extMatch = /\.([a-z0-9]+)$/iu.exec(label)
    files.push({ name: label, ext: extMatch ? extMatch[1]!.toLowerCase() : undefined })
  }
  for (const f of textFiles) {
    const extMatch = /\.([a-z0-9]+)$/iu.exec(f.name)
    files.push({ name: f.name, ext: extMatch ? extMatch[1]!.toLowerCase() : undefined })
  }
  return files
}

/** 将外部 agent 的 ExternalMessage[] 完整投影为共享聊天列表所需的 ChatMessage[]。 */
export function externalChatMessages(
  messages: readonly ExternalMessage[],
  imageRefs?: ReadonlyMap<string, string>,
  imageThumbs?: ReadonlyMap<string, string>,
  arrivingReplyId?: string,
  liveToolIds?: ReadonlySet<string>,
) {
  const chat: ChatMessage[] = []
  const inputHistory: ChatMessage[] = []
  const sourceById = new Map<number, ExternalMessage>()
  for (const msg of messages) {
    for (const [tIdx, tool] of (msg.tools ?? []).entries()) {
      const id = chat.length + 1
      const item = toolMessage(tool, id, imageRefs, imageThumbs)
      item._syncKey = `${msg.id}:tool:${tool.toolId ?? tIdx}`
      item._replayedTool = !liveToolIds?.has(item._syncKey)
      sourceById.set(id, msg)
      chat.push(item)
    }
    if (msg.questionRecord?.items.length) {
      const id = chat.length + 1
      sourceById.set(id, msg)
      const items = msg.questionRecord.items
      chat.push({
        id,
        _syncKey: msg.id,
        _createdAt: msg.createdAt,
        role: 'interaction',
        text: '',
        time: displayTime(msg.createdAt),
        interaction: {
          promptId: id,
          kind: 'question',
          title: local('需要回答', 'Question', '質問'),
          body: '',
          options: [],
          resolved: true,
          questions: items.map((item, index) => ({ id: `question-${index}`, title: item.question })),
          questionAnswers: items.map((item, index) => ({ question_id: `question-${index}`, text: item.answer })),
        },
      })
      continue
    }
    if (msg.text || !msg.tools?.length) {
      const id = chat.length + 1
      if (msg.notice) {
        sourceById.set(id, msg)
        chat.push({
          id,
          _syncKey: msg.id,
          _createdAt: msg.createdAt,
          role: 'system',
          text: msg.notice.text,
          time: displayTime(msg.createdAt),
        })
        continue
      }
      const isUser = msg.role === 'user'
      const isCompacted = msg.role === 'context_compacted'
      const isSystem = msg.role === 'system'
      const { body: main, files: textFiles } = isUser && !msg.handoffFrom
        ? splitFiles(msg.text)
        : { body: msg.text, files: [] }
      const files = externalMessageFiles(msg, textFiles)
      const role: ChatMessage['role'] = isUser ? 'user' : isCompacted ? 'context_compacted' : isSystem ? 'system' : 'ai'
      const item: ChatMessage = {
        id,
        _syncKey: msg.id,
        _createdAt: msg.createdAt,
        role,
        text: isUser && !msg.handoffFrom ? main : msg.text,
        time: msg.unsent ? local('未发送', 'Not sent', '未送信') : displayTime(msg.createdAt),
        streaming: Boolean(msg.streaming),
        ...(arrivingReplyId && msg.id === arrivingReplyId ? { _revealOnArrival: true } : {}),
        references: msg.references,
        ...(files.length ? { files } : {}),
        ...(msg.handoffFrom ? {
          agentMessage: {
            from_agent: msg.handoffFrom.driverId,
            from_session_id: msg.handoffFrom.sessionNumber,
            from_session_title: msg.handoffFrom.sessionTitle,
            from_message_id: null,
            sent_at: null,
          },
        } : {}),
        ...(role === 'ai' && !msg.streaming && msg.text
          ? { html: decorateLocalLinks(renderChatMd(msg.text, msg.references)) }
          : {}),
      }
      sourceById.set(id, msg)
      chat.push(item)
      if (isUser && !msg.unsent) inputHistory.push(item)
    }
  }
  return { messages: chat, sourceById, inputHistory }
}

// 保留原始消息供来源跳转与流式渲染，工具分组和生图边界由 GuguChat 统一处理。
export function externalChatRows(
  messages: readonly ExternalMessage[],
  imageRefs?: ReadonlyMap<string, string>,
  imageThumbs?: ReadonlyMap<string, string>,
) {
  const source: ExternalMessage[] = []
  const chat: ChatMessage[] = []
  for (const msg of messages) {
    for (const tool of msg.tools ?? []) {
      source.push(msg)
      chat.push(toolMessage(tool, chat.length + 1, imageRefs, imageThumbs))
    }
    if (msg.text || !msg.tools?.length) {
      source.push(msg)
      const notice = msg.notice?.text
      const role = notice || msg.role === 'system' ? 'system'
        : msg.role === 'user' ? 'user'
        : msg.role === 'context_compacted' ? 'context_compacted' : 'ai'
      chat.push({ id: chat.length + 1, role, text: notice ?? msg.text, time: displayTime(msg.createdAt) })
    }
  }
  return projectChatRows(chat).rows.map(({ messageIndex, tools }) => {
    const msg = source[messageIndex]!
    const notice = msg.notice?.text
    const plainUser = msg.role === 'user' && !msg.handoffFrom && !notice
    const { body: main, files } = plainUser
      ? splitFiles(msg.text) : { body: notice ?? msg.text, files: [] }
    const { body, quotes } = plainUser
      ? splitChatMessageQuotes(main)
      : { body: notice ?? msg.text, quotes: [] }
    return { msg, tools, body, quotes, files, timestamp: chat[messageIndex]!.time }
  })
}
