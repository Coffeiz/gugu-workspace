import type { AgentRunEvent } from '../../shared/ir.js'
import type { ExternalToolCard } from '../../shared/ui.js'
import { object, rows, str, type Frame } from '../rpc.js'

type Update = Extract<AgentRunEvent, { type: 'tool.updated' }>
// 仅投影可读字段，不把协议帧、环境变量或任意参数对象发给渲染进程。
export function display(value: string) {
  return value
    .replace(/(bearer\s+|(?:password|api[_-]?key|token|secret)["']?\s*[:=]\s*["']?)[^\s"']+/gi, '$1***')
    .replace(/\b(?:sk-|ghp_)[\w-]{10,}/g, '***')
    .slice(0, 8192)
}
function toolDescription(...candidates: unknown[]) {
  for (const value of candidates) {
    const text = str(value).trim()
    if (text && text.length <= 160 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return display(text)
  }
}

function commandAction(item: Frame, acp: boolean, command: string): ExternalToolCard['commandAction'] {
  if (acp) return command || item.kind === 'execute' ? 'command' : undefined
  if (item.type !== 'commandExecution') return
  const actions = rows(item.commandActions)
  if (actions.length !== 1) return 'command'
  switch (actions[0]?.type) {
    case 'read': return 'read'
    case 'listFiles': return 'directory'
    case 'search': return 'search'
    default: return 'command'
  }
}

export function toolUpdate(method: string, p: Frame): Update | undefined {
  const acp = method === 'session/update'
  const t = object(acp ? p.update : p.item)
  if (
    acp
      ? !['tool_call', 'tool_call_update'].includes(str(t.sessionUpdate))
      : !['item/started', 'item/completed'].includes(method) ||
        ![
          'commandExecution',
          'fileChange',
          'mcpToolCall',
          'dynamicToolCall',
          'webSearch',
          'imageView',
          'collabAgentToolCall',
          'imageGeneration',
        ].includes(str(t.type))
  )
    return
  const toolId = str(acp ? t.toolCallId : t.id)
  if (!toolId) return
  const raw = object(t.rawInput)
  const command = str(t.command) || str(raw.CommandLine) || str(raw.command)
  const paths = rows(t.changes)
    .map((c) => str(c.path))
    .filter(Boolean)
    .join('\n')
  const input =
    command ||
    paths ||
    str(t.query) ||
    str(t.path) ||
    str(object(t.arguments).query) ||
    str(object(t.arguments).path) ||
    str(raw.AbsolutePath) ||
    str(raw.TargetFile) ||
    str(raw.DirectoryPath) ||
    str(raw.Query) ||
    str(raw.toolSummary) ||
    (t.sessionUpdate === 'tool_call_update' ? '' : str(t.title))
  const result = object(t.result)
  const output =
    str(t.aggregatedOutput) ||
    str(t.rawOutput) ||
    str(object(t.rawOutput).Output) ||
    str(object(t.error).message) ||
    rows(t.content ?? result.content)
      .map((c) => str(object(c.content).text) || str(c.text) || str(c.path))
      .filter(Boolean)
      .join('\n')
  const exit = typeof t.exitCode === 'number' ? t.exitCode : undefined
  const status =
    t.status === 'failed' || t.status === 'declined' || (exit !== undefined && exit !== 0)
      ? 'failed'
      : t.status === 'cancelled' || t.status === 'interrupted'
        ? 'cancelled'
        : t.status === 'completed' || (method === 'item/completed' && t.status !== 'inProgress')
          ? 'completed'
          : 'running'
  return {
    type: 'tool.updated',
    toolId,
    commandAction: commandAction(t, acp, command),
    description: toolDescription(t.description, raw.toolSummary, raw.Description, raw.description,
      acp && t.title !== command && !/^[a-zA-Z0-9_.:-]+$/.test(str(t.title)) ? t.title : undefined),
    title: display(str(t.tool) || str(t.name) || str(t.title) || str(t.type)).slice(0, 128),
    input: display(input) || undefined,
    summary: display([exit === undefined ? '' : '退出码 ' + exit, output].filter(Boolean).join('\n')) || undefined,
    status,
    durationMs: typeof t.durationMs === 'number' ? t.durationMs : undefined,
  }
}
export function mergeTool(e: Update, old?: ExternalToolCard): ExternalToolCard {
  const updatedAt = new Date().toISOString()
  if (old && old.status !== 'running' && e.status === 'running') return old
  return {
    toolId: e.toolId,
    description: e.description || old?.description,
    commandAction: e.commandAction === 'command' && old?.commandAction ? old.commandAction : e.commandAction ?? old?.commandAction,
    title: e.title || old?.title || '工具',
    input: e.input || old?.input,
    summary: e.summary || old?.summary,
    status: e.status,
    durationMs: e.durationMs ?? old?.durationMs,
    startedAt: old?.startedAt ?? updatedAt,
    updatedAt,
  }
}
export function settleTool(t: ExternalToolCard, cancelled = false): ExternalToolCard {
  return t.status === 'running' ? { ...t, status: cancelled ? 'cancelled' : 'unknown' } : t
}
