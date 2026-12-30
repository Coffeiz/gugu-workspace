import type { AgentRunEvent } from '../../shared/ir.js'
import type { ExternalToolCard, ExternalToolIdentity, NativeDriver } from '../../shared/ui.js'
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

function parseObject(value: unknown): Frame {
  if (typeof value === 'string' && value.length <= 16384) {
    const trimmed = value.trim()
    if (trimmed.startsWith('{')) {
      try { return object(JSON.parse(trimmed)) } catch { return {} }
    }
  }
  return object(value)
}

function identifier(value: unknown) {
  const name = str(value)
  return /^[a-zA-Z0-9_][a-zA-Z0-9_.:/-]{0,127}$/.test(name) ? name : undefined
}

const actions: Readonly<Record<string, ExternalToolIdentity['action']>> = {
  read: 'read', edit: 'edit', delete: 'delete', search: 'search', execute: 'execute', fetch: 'fetch',
  fileChange: 'edit', commandExecution: 'execute', webSearch: 'search',
  imageView: 'image', imageGeneration: 'generate_image',
}

export function toolIdentity(item: Frame, acp: boolean, driver?: NativeDriver): ExternalToolIdentity {
  const raw = object(item.rawInput)
  const args = object(item.args)
  // DSH 用 title 传稳定名称，kind 为 other 时按已知工具名分类。
  const dshName = driver === 'dsh' ? identifier(item.title) : undefined
  const qualified = /^mcp__([a-zA-Z0-9_-]+?)__([a-zA-Z0-9_.:-]+)$/.exec(str(raw.toolName || item.name || item.tool || dshName))
  const server = acp ? raw.ServerName ?? args.ServerName ?? qualified?.[1] : item.server
  const name = acp ? raw.ToolName ?? args.ToolName ?? qualified?.[2] ?? raw.toolName ?? item.name ?? item.tool ?? dshName : qualified?.[2] ?? item.tool ?? item.name
  const serverName = identifier(server)
  const toolName = identifier(name)
  const businessArgs = acp ? parseObject(raw.Arguments ?? args.Arguments ?? raw.params) : parseObject(item.arguments)
  const businessToolName = serverName === 'gugu' && toolName === 'gugu_call_tool'
    ? identifier(businessArgs.tool_name ?? businessArgs.name) : undefined
  const kind = str(acp ? item.kind : item.type)
  const dshRead = driver === 'dsh' && !serverName && toolName === 'read'
  return {
    toolName, serverName, businessToolName,
    nativeTitle: toolDescription(item.title),
    action: dshRead ? 'read' : Object.hasOwn(actions, kind) ? actions[kind] : undefined,
  }
}

export function dshHistoryTool(card: ExternalToolCard): ExternalToolCard {
  let rawInput: unknown
  if (card.input && card.input.length <= 8192) {
    try { rawInput = JSON.parse(card.input) } catch { /* 原生参数可能不是 JSON。 */ }
  }
  return { ...card, ...toolIdentity({ title: card.toolName ?? card.title, rawInput: { params: rawInput } }, true, 'dsh') }
}

export function toolUpdate(method: string, p: Frame, driver?: NativeDriver): Update | undefined {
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
    str(raw.Path) ||
    str(raw.AbsolutePath) ||
    str(raw.TargetFile) ||
    str(raw.DirectoryPath) ||
    str(raw.Query) ||
    str(raw.toolSummary) ||
    (t.sessionUpdate === 'tool_call_update' ? '' : str(t.title))
  const result = object(t.result)
  const imageSavedPath = (t.type === 'imageGeneration')
    ? str(t.savedPath) || str(t.outputPath) || str(t.filePath) || str(result.savedPath) || str(result.path)
    : ''
  const output =
    imageSavedPath ||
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
    identity: toolIdentity(t, acp, driver),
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
  const startedAt = old?.startedAt ?? updatedAt
  const elapsed = old?.status === 'running' && e.status !== 'running'
    ? Date.parse(updatedAt) - Date.parse(startedAt)
    : NaN
  const durationMs = e.durationMs ?? old?.durationMs ?? (Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : undefined)
  return {
    toolId: e.toolId,
    toolName: e.identity?.toolName ?? old?.toolName,
    serverName: e.identity?.serverName ?? old?.serverName,
    nativeTitle: old?.nativeTitle ?? e.identity?.nativeTitle,
    businessToolName: e.identity?.businessToolName ?? old?.businessToolName,
    action: old?.action ?? e.identity?.action,
    description: e.description || old?.description,
    commandAction: e.commandAction === 'command' && old?.commandAction ? old.commandAction : e.commandAction ?? old?.commandAction,
    title: old?.title || e.title || '',
    input: e.input || old?.input,
    summary: e.summary || old?.summary,
    status: e.status,
    durationMs,
    startedAt,
    updatedAt,
  }
}
export function settleTool(t: ExternalToolCard, cancelled = false): ExternalToolCard {
  return t.status === 'running' ? { ...t, status: cancelled ? 'cancelled' : 'unknown' } : t
}
