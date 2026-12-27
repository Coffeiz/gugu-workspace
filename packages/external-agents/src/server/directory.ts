import { nativeProviders } from '../shared/ui.js'
import { createHash } from 'node:crypto'
import type { ExternalService } from './index.js'
import { blocked, draftSession, type Registry, type Binding } from './store.js'
import type { ExternalSessionDetail, MessageOrigin } from '../shared/ui.js'
import type { McpAccess, McpTool } from './mcp.js'
import { str, type Frame } from './rpc.js'

type ApproveSend = (target: string, message: string) => Promise<boolean>
export interface LocalTools {
  search(tools: McpTool[], input: Frame): unknown
  resolve(input: Frame): { name: string; args: Frame }
  catalog(platforms: string[]): McpTool[]
  parse(name: string, args: Frame): Frame
  call(name: string, args: Frame, request: string, valid: () => void, approveSend?: ApproveSend, origin?: MessageOrigin, selfRun?: string): Promise<unknown>
  confirm(message: string): Promise<boolean>
  check(): void
}
const offset = 2147483647
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
function phase(b: Binding) {
  return b.state === 'waiting' ? 'waiting_confirmation' : blocked(b.state) ? 'running' : 'idle'
}
function summary(b: Binding) {
  return {
    session_id: b.number + offset,
    title: b.title,
    platform: b.driver,
    workspace_id: b.directory,
    source: b.driver,
    updated_at: b.updated,
    execution_phase: phase(b),
    status: b.state,
    model_id: b.model,
    reasoning_effort: b.effort,
  }
}
export function windowMessages(messages: Frame[], args: Frame) {
  const n = Number(args.limit)
  let found = messages.filter(
    (m) =>
      (!args.role || args.role === 'all' || m.role === args.role) &&
      (!args.query || str(m.content).toLowerCase().includes(str(args.query).toLowerCase())) &&
      (!args.before_seq || Number(m.seq) < Number(args.before_seq)) &&
      (!args.after_seq || Number(m.seq) > Number(args.after_seq)),
  )
  const anchor = args.around_message_id ? found.findIndex((m) => m.message_id === args.around_message_id) : 0
  if (anchor < 0) throw new Error()
  const start = args.after_seq
    ? 0
    : args.around_message_id
      ? Math.max(0, anchor - Math.floor(n / 2))
      : Math.max(0, found.length - n)
  return {
    messages: found.slice(start, start + n).map((m) => ({ ...m, content: str(m.content).slice(0, 8000) })),
    has_more: found.length > n,
  }
}
export class ExternalDirectory {
  constructor(
    private store: Registry,
    private service: ExternalService,
    private local: LocalTools,
  ) {}
  platforms() {
    return [...new Set(['gugu', ...this.service.visibleBindings().map((b) => b.driver)])]
  }
  list() {
    return this.service.visibleBindings().map(summary)
  }
  private binding(id: number) {
    const b = this.service.visibleBindings().find((row) => row.number + offset === id)
    if (!b) throw new Error()
    return b
  }
  async route(
    name: string,
    args: Frame,
    key: string,
    valid: () => void = () => this.local.check(),
    approveSend?: ApproveSend,
    origin?: MessageOrigin,
    selfRun?: string,
  ): Promise<unknown> {
    valid()
    const id = Number(args.session_id)
    if (name === 'platforms') return this.platforms()
    if (name === 'list') return this.list()
    if (!args.session_id || id <= offset) return this.local.call(name, args, key, valid, approveSend, origin, selfRun)
    let b = this.binding(id)
    const request = hash(JSON.stringify([name === 'receipt' ? 'session_send' : name, key, b.id])).slice(0, 36)
    if (name === 'receipt' || name === 'session_send') {
      const previous = this.store.receipt(b.id, request)
      if (previous) return { ...previous, dispatch: 'replayed', target_session_id: id }
      if (name === 'receipt') return null
    }
    if (name === 'session_set' && args.action === 'set') {
      const replay = this.store.configReceipt(b.id, request)
      if (replay) return { ...JSON.parse(replay), replayed: true }
    }
    if (b.intent) return { status: 'unknown', error: '模型修改结果待核对' }
    const d = (await this.service.invoke({ action: 'read', id: b.id })) as ExternalSessionDetail
    valid()
    const refreshed = this.store.get(b.id)
    if (refreshed.latest !== b.latest || refreshed.revision !== b.revision) throw new Error()
    b = refreshed
    if (d.lastError || !this.service.connected(b)) {
      if (name === 'session_read') return { error: d.lastError || '原生客户端未连接，请重新核对账号。' }
      throw new Error()
    }
    if (name === 'session_read') {
      const messages = d.messages
        .filter((m) => !m.unsent && m.text && m.role !== 'system')
        .map((m, i) => ({
          message_id: i + 1,
          seq: i + 1,
          role: m.role,
          content: m.text,
          ...(m.handoffFrom && {
            received_from_session_id: m.handoffFrom.sessionNumber,
            received_from_session_title: m.handoffFrom.sessionTitle,
            received_from_agent: m.handoffFrom.driverId,
          }),
          created_at: m.createdAt,
        }))
      return { ...summary(b), ...windowMessages(messages, args) }
    }
    if (name === 'session_send') {
      if (blocked(d.state)) return { error: '目标忙碌或需要核对，未重复投递' }
      if (approveSend && !(await approveSend(b.driver + ' · ' + b.title, str(args.message))))
        return { error: '未获授权，消息未发送' }
      valid()
      const target = this.store.get(b.id)
      if (target.revision !== b.revision || target.latest !== b.latest || !this.service.connected(target))
        return { error: '目标会话已变化，消息未发送' }
      await this.service.invoke(
        { action: 'send', id: b.id, text: str(args.message), clientId: request },
        valid, origin,
      )
      return { ...this.store.receipt(b.id, request), target_session_id: id, dispatch: 'started' }
    }
    if (name !== 'session_set') throw new Error()
    const self = origin?.driverId === b.driver && origin.sessionNumber === id
    if (args.action === 'set' && args.workspace_id !== undefined) {
      if (typeof args.workspace_id !== 'string') return { error: '请使用桌面工作区 ID' }
      return this.service.requestWorkspace(b, args.workspace_id, self, request, valid, message => this.local.confirm(message))
    }
    const options = d.models ?? []
    const model = options.find((m) => m.id === d.selectedModelId)
    if (args.action === 'get')
      return {
        ...summary(b),
        model: {
          id: model?.id ?? null,
          name: model?.label ?? null,
          reasoning_effort: model?.variant ?? d.effort ?? 'default',
        },
        capabilities: {
          change_workspace: (draftSession(b) || nativeProviders[b.driver].switchWorkspace) && (!blocked(b.state) || (self && b.state === 'running')),
          change_model: !blocked(b.state),
          change_reasoning: !blocked(b.state) && !!(model?.variant || model?.efforts?.length),
        },
        ...(args.include_models ? {
          available_models: options.map((m) => ({
            id: m.id,
            name: m.label,
            reasoning_efforts:
              m.efforts ?? options.filter((o) => o.family && o.family === m.family).flatMap((o) => o.variant ? [o.variant] : []),
          })),
        } : {}),
      }
    if (blocked(b.state)) return { error: '目标忙碌' }
    let next = options.find((m) => m.id === (args.model_id ?? model?.id))
    if (!next) return { error: '模型不可用' }
    let effort =
      args.reasoning_effort === 'default'
        ? undefined
        : str(args.reasoning_effort) || this.store.preference(b.id, next.id)
    if (nativeProviders[b.driver].effort === 'config') {
      // 档位由当前模型动态返回，不能对新模型沿用上一模型的档位。
      if (args.reasoning_effort === 'default') return { error: '请从当前模型的推理档位中选择' }
      if (!args.reasoning_effort) effort = next.id === model?.id ? d.effort : undefined
    }
    if (next.family && args.reasoning_effort) {
      const family = next.family
      next = options.find((m) => m.family === family && m.variant === effort)
      effort = undefined
    }
    if (!next || (effort && !next.efforts?.includes(effort))) return { error: '不支持该档位' }
    const previous = { model_id: model?.id ?? null, reasoning_effort: model?.variant ?? d.effort ?? 'default' }
    const current = { model_id: next.id, reasoning_effort: next.variant ?? effort ?? 'default' }
    const changed = JSON.stringify(previous) !== JSON.stringify(current)
    const result = {
      session_id: id,
      platform: b.driver,
      previous,
      current,
      changed,
      effective_from: 'next_run',
      active_run_affected: false,
    }
    if (
      changed &&
      !(await this.local.confirm(
        b.driver +
          ' · ' +
          b.title +
          '\n' +
          previous.model_id +
          ' / ' +
          previous.reasoning_effort +
          ' → ' +
          current.model_id +
          ' / ' +
          current.reasoning_effort,
      ))
    )
      return { error: '需要用户确认' }
    valid()
    if (!this.service.connected(b)) throw new Error()
    return this.service.applyPreference(b, request, next.id, effort, result, valid)
  }
  access(id: string): McpAccess | undefined {
    const b = this.store.get(id)
    if (!b.mcpGeneration) return
    const valid = () => {
      this.local.check()
      const current = this.store.get(id)
      if (
        current.mcpGeneration !== b.mcpGeneration ||
        current.latest !== b.latest ||
        !this.service.validRunRevision(b, current) ||
        !this.service.connected(current) ||
        !['running', 'waiting', 'recorded'].includes(current.state)
      )
        throw new Error()
    }
    const catalog = this.local.catalog(this.platforms())
    return {
      tools: bridgeTools(),
      call: async (name, input, call) => {
        valid()
        if (name === 'gugu_search_tools') return this.local.search(catalog, input)
        if (
          name !== 'gugu_call_tool' ||
          typeof input.tool_name !== 'string' ||
          !input.arguments ||
          typeof input.arguments !== 'object' ||
          Array.isArray(input.arguments) ||
          Object.keys(input).some((key) => key !== 'tool_name' && key !== 'arguments') ||
          !catalog.some((t) => t.name === input.tool_name)
        )
          throw new Error()
        const { name: op, args: params } = this.local.resolve(input)
        if (op !== input.tool_name) throw new Error()
        const args = this.local.parse(op, params)
        const key = JSON.stringify([id, this.store.get(id).latest, call])
        if (op === 'session_send' && Number(args.session_id) === b.number + offset) throw new Error()
        if (op === 'session_set' && args.session_id === undefined) args.session_id = b.number + offset
        if (op === 'session_list') {
          const entries = (await this.local.call(op, args, key, valid)) as Frame[]
          valid()
          return {
            sessions: [...entries, ...this.list()]
              .filter(
                (e) =>
                  (args.platform === 'all' || e.platform === args.platform) &&
                  (!args.status || args.status === 'all' || e.execution_phase === args.status) &&
                  (!args.source || e.source === args.source) &&
                  str(e.title).toLowerCase().includes(str(args.query).toLowerCase()),
              )
              .sort((a, b) => str(b.updated_at).localeCompare(str(a.updated_at)))
              .slice(0, Number(args.limit)),
          }
        }
        const value = await this.route(op, args, key, valid, (target, message) =>
          this.service.approveSend(b, target, message),
          { sessionNumber: b.number + offset, sessionTitle: b.title, driverId: b.driver },
        )
        valid()
        return value
      },
    }
  }
}

export function bridgeTools() {
  const schema = (properties: Frame, required: string[] = []) => ({
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  })
  const tools = [
    {
      name: 'gugu_search_tools',
      description:
        '发现当前会话获授权的咕咕工具。用 query 搜索，或传 names 获取指定工具的参数定义。用 gugu_call_tool 调用返回的原名。',
      inputSchema: schema({
        query: { type: 'string' },
        names: { type: 'array', items: { type: 'string' } },
        limit: { type: 'integer', minimum: 1, maximum: 20 },
      }),
    },
    {
      name: 'gugu_call_tool',
      description:
        '调用 gugu_search_tools 发现的业务工具。tool_name 使用返回的原名，不加前缀，arguments 按其参数定义填写。',
      inputSchema: schema({ tool_name: { type: 'string' }, arguments: { type: 'object' } }, [
        'tool_name',
        'arguments',
      ]),
    },
  ]
  return tools
}
