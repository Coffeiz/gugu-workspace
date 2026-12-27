import { describeShellActivity, shellOperationDescription } from '@gugu/agent/shell-activity'
import { shellActivityLabel, toolLabelLocale, toolNames } from '@gugu/agent/sessions/tool-labels'
import { getLocale } from '@/i18n'
import { splitChatMessageQuotes } from '@/components/common/gugu-chat/messages/cards/chatDocText'
import { displayTime } from '@/components/common/gugu-chat/messages/messageDisplay'
import { projectChatRows } from '@/components/common/gugu-chat/messages/tools/toolActivity'
import type { ChatMessage } from '@/components/common/gugu-chat/chatTypes'
import type { ExternalMessage, ExternalToolCard } from '../types'
import { local } from './locale'

function externalToolLabel(tool: ExternalToolCard, isCommand: boolean) {
  const description = shellOperationDescription({ description: tool.description })
  if (description) return description
  const locale = toolLabelLocale(getLocale())
  const names = toolNames[locale]
  if (isCommand) {
    // 旧会话只存了原始命令，剥离常见的登录 Shell 包装后复用咕咕的命令识别。
    const command = tool.input?.replace(/^(?:\/\S+\/)?(?:zsh|bash|sh) -l?c (['"])(.*)\1$/u, '$2')
    const parsed = describeShellActivity({ command })
    const activity = tool.commandAction && tool.commandAction !== 'command' && parsed?.action !== tool.commandAction
      ? { action: tool.commandAction } : parsed
    return shellActivityLabel(activity, locale, true) ?? names.shell
  }
  switch (tool.title) {
    case 'fileChange': return names.edit_file
    case 'webSearch': return names.web_search
    case 'imageView': return names.view_media
    case 'imageGeneration': return names.generate_image
  }
}

function toolMessage(tool: ExternalToolCard, id: number): ChatMessage {
  const isCommand = !!tool.commandAction || ['commandExecution', 'run_command', 'shell'].includes(tool.title)
  const label = externalToolLabel(tool, isCommand)
  return {
    id,
    role: 'tool',
    text: tool.summary ?? '',
    html: '',
    time: '',
    toolName: isCommand ? 'shell' : tool.title,
    toolLabelOverride: isCommand ? undefined : label,
    shellDescription: isCommand ? label : undefined,
    toolInput: tool.input,
    toolDurationMs: tool.durationMs,
    toolStartedAt: tool.status === 'running' ? tool.startedAt : undefined,
    toolStatus: tool.status === 'completed' ? 'success' : tool.status === 'failed' ? 'error' : tool.status,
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

// 保留原始消息供来源跳转与流式渲染，工具分组和生图边界由 GuguChat 统一处理。
export function externalChatRows(messages: readonly ExternalMessage[]) {
  const source: ExternalMessage[] = []
  const chat: ChatMessage[] = []
  for (const msg of messages) {
    for (const tool of msg.tools ?? []) {
      source.push(msg)
      chat.push(toolMessage(tool, chat.length + 1))
    }
    if (msg.text || !msg.tools?.length) {
      source.push(msg)
      chat.push({ id: chat.length + 1, role: msg.role === 'user' ? 'user' : 'ai', text: msg.text, time: displayTime(msg.createdAt) })
    }
  }
  return projectChatRows(chat).rows.map(({ messageIndex, tools }) => {
    const msg = source[messageIndex]!
    const { body: main, files } = msg.role === 'user' && !msg.handoffFrom
      ? splitFiles(msg.text) : { body: msg.text, files: [] }
    const { body, quotes } = msg.role === 'user' && !msg.handoffFrom
      ? splitChatMessageQuotes(main)
      : { body: msg.text, quotes: [] }
    return { msg, tools, body, quotes, files, timestamp: chat[messageIndex]!.time }
  })
}
