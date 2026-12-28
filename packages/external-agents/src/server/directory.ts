import { nativeProviders, dispatchReceipt, preferenceReceipt } from '../shared/ui.js'
import { createHash } from 'node:crypto'
import type { ExternalService, ImReply } from './index.js'
import { blocked, draftSession, type Registry, type Binding } from './store.js'
import type { ExternalSessionDetail, MessageOrigin } from '../shared/ui.js'
import type { McpAccess, McpTool } from './mcp.js'
import { str, type Frame } from './rpc.js'

type McpPermissions = {
  validateSend(): void
  settings(message: string): Promise<boolean>
  write?(summary: string, force: boolean): Promise<boolean>
  detail(target: string): Promise<boolean>
  root(): Promise<string>
}
type ConfirmChange = (summary: string, version: unknown) => Promise<boolean>
export interface LocalTools {
  merge(rows: ReturnType<typeof summary>[], input: Frame): unknown[]
  project: McpAccess['project']
  search(tools: McpTool[], input: Frame): unknown
  resolve(input: Frame): { name: string; args: Frame }
  catalog(platforms: string[]): McpTool[]
  parse(name: string, args: Frame): Frame
  call(name: string, args: Frame, request: string, valid: () => void, permissions?: McpPermissions, origin?: MessageOrigin, selfRun?: string, confirmChange?: ConfirmChange): Promise<unknown>
  check(): void
}
const offset = 2147483647
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
function phase(b: Binding) {
  if (b.state === 'unknown') return 'unknown'
  if (b.state === 'recorded') return 'queued'
  return b.state === 'waiting' ? 'waiting_confirmation' : blocked(b.state) ? 'running' : 'idle'
}
function summary(b: Binding, question = false) {
  return {
    session_id: b.number + offset,
    title: b.title,
    platform: b.driver,
    workspace_id: b.directory,
    source: b.driver,
    chat_type: null,
    capabilities: {
      read: true, send: true, get_settings: true,
      change_approval_mode: Boolean(nativeProviders[b.driver].automatic),
      approval_scopes: nativeProviders[b.driver].automatic ? ['session'] : [],
    },
    updated_at: b.updated,
    execution_phase: question ? 'waiting_input' : phase(b),
    ...(b.state === 'waiting' ? { interaction: {kind: question ? 'question' : 'confirmation', title:question ? '等待回答' : '等待确认', requires_owner:true} } : {}),
    status: b.state,
    model_id: b.model,
    reasoning_effort: b.effort,
  }
}
function windowMessages(messages: Frame[], args: Frame) {
  const n = Number(args.limit)
  const anchor = args.around_message_id ? messages.find(m => m.message_id === args.around_message_id) : undefined
  if (args.around_message_id && !anchor) return { messages: [], has_more: false }
  const found = messages.filter(m =>
    (!args.role || args.role === 'all' || m.role === args.role) &&
    (!args.query || str(m.content).toLowerCase().includes(str(args.query).toLowerCase())) &&
    (!args.before_seq || Number(m.seq) < Number(args.before_seq)) &&
    (!args.after_seq || Number(m.seq) > Number(args.after_seq)))
  let start = args.after_seq ? 0 : Math.max(0, found.length - n)
  if (anchor) {
    const older = found.filter(m => Number(m.seq) < Number(anchor.seq)).length
    const remaining = n - Number(found.includes(anchor))
    start = Math.min(start, Math.max(0, older - Math.floor(remaining / 2)))
  }
  return {
    messages: found.slice(start, start + n).map(m => ({ ...m, content: Array.from(str(m.content)).slice(0, 1200).join('') })),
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
    return this.service.visibleBindings().map(b => summary(b,this.service.waitingForInput(b)))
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
    permissions?: McpPermissions,
    origin?: MessageOrigin,
    selfRun?: string,
    reply?: ImReply,
  ): Promise<unknown> {
    valid()
    const id = Number(args.session_id)
    if (name === 'platforms') return this.platforms()
    if (name === 'list') return this.list()
    // 内置调用先生成变更摘要，确认后重走同一条路径，复核目标版本再执行。
    let plan: { summary: string; version: string } | undefined
    const confirmChange: ConfirmChange = async (summary, revision) => {
      if (permissions) return permissions.settings(summary)
      if (origin?.driverId !== 'gugu' || !key || !selfRun) return false
      const version = hash(JSON.stringify([key, origin.sessionNumber, selfRun, id, revision, summary]))
      if (args.expected === undefined) plan = { version, summary }
      return args.expected === version
    }
    if (!args.session_id || id <= offset) {
      const result = await this.local.call(name, args, key, valid, permissions, origin,
        origin?.sessionNumber === id ? selfRun : undefined, confirmChange)
      return plan ?? result
    }
    const remote = name === 'session_interact' || name === 'session_approval'
    if (remote && (permissions || origin?.driverId !== 'gugu' || !key)) throw new Error()
    if (name === 'session_set' && (args.approval_mode || args.approval_scope)) throw new Error()
    if (name === 'tracking') {
      if (permissions || origin?.driverId !== 'gugu') throw new Error()
      const target = this.service.visibleBindings().find(row => row.number + offset === id)
      return target ? this.store.trackingState(target.id,str(args.delivery_id),origin.sessionNumber) : 'unknown'
    }
    let b = this.binding(id)
    const request = hash(JSON.stringify([name === 'receipt' ? 'session_send' : name, key, b.id])).slice(0, 36)
    if (name === 'session_approval') {
      const previous = this.store.configReceipt(b.id, request)
      if (previous) {
        const { intent, ...receipt } = JSON.parse(previous)
        return intent === hash(JSON.stringify([origin?.sessionNumber, args.approval_mode, args.approval_scope]))
          ? { ...receipt, replayed: true } : { error: '原请求与本次参数不符' }
      }
    }
    if (name === 'receipt' || name === 'session_send') {
      const previous = this.store.receipt(b.id, request)
      if (previous) return dispatchReceipt(id, previous, 'replayed')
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
    const connected = this.service.connected(b)
    const readSettings = name === 'session_set' && args.action === 'get'
    const permission_stats = connected && (name === 'session_read' || readSettings) ? this.service.permissionStats(b) : null
    if (d.lastError || !connected) {
      if (name === 'session_read' || (readSettings && permission_stats)) return { permission_stats, error: d.lastError || '原生客户端未连接，请重新核对账号。' }
      throw new Error()
    }
    if (remote && origin) {
      const version = hash(JSON.stringify([this.store.generation, b.id, b.native, b.instance, b.identity,
        b.directory, b.latest, b.revision, b.approval, b.mcpGeneration, origin.sessionNumber]))
      const target = `会话 #${origin.sessionNumber} → ${b.driver} #${id} · 工作区 ${b.directory}`
      if (name === 'session_approval') {
        const mode = args.approval_mode
        if (!nativeProviders[b.driver].automatic || args.approval_scope !== 'session' ||
            (mode !== 'auto' && mode !== 'confirm') || args.delivery_id !== undefined)
          return { error: '目标不支持该权限范围，请明确指定 session', code: 'unsupported_scope' }
        const result = { status: 'applied', previous: b.approval, current: mode, scope: 'session',
          changed: mode !== b.approval, effective_from: 'next_run', pending_operation_approved: false }
        if (!result.changed) return { ...result, status: 'unchanged' }
        if (!args.expected) return { version, summary: `${target}
会话权限 ${b.approval} → ${mode}，从下一次运行持续生效。自动模式会自动批准驱动允许的操作，可能修改文件或执行命令。${b.driver === 'codex' ? '可能访问工作区以外的文件和网络。' : '实际权限受原生客户端及沙箱约束，客户端仍可能询问。'}可在目标会话切回确认模式。本次待批操作不受影响。` }
        if (args.expected !== version) return { error: '权限确认已过期' }
        valid()
        this.service.applySessionApproval(b, mode, request, JSON.stringify({ ...result,
          intent: hash(JSON.stringify([origin.sessionNumber, mode, args.approval_scope])) }))
        return result
      }
      if (this.service.requiresLocalApproval(b.id)) return { status: 'unknown', error: '请在发起会话中处理此请求' }
      const card = d.pendingInteraction
      const stale = { status: 'expired', ...(args.action === 'respond' && { error: '请求已失效或已处理' }) }
      if (args.delivery_id && (args.delivery_id !== b.latest ||
          this.store.trackingState(b.id, str(args.delivery_id), origin.sessionNumber) === 'unknown')) return stale
      if (!card || !b.latest || b.state !== 'waiting')
        return args.interaction_id ? stale : { status: b.state === 'unknown' ? 'unknown' : 'none' }
      if (card.expired || card.deliveryId !== b.latest || !this.store.pendingRequest(b.latest, card.requestId)) return stale
      const interaction_id = hash(JSON.stringify([version, card]))
      if (args.interaction_id && args.interaction_id !== interaction_id) return stale
      const permission = card.kind === 'permission'
      const options = card.options?.filter(o => o.kind === 'allow_once' || o.kind === 'deny') ?? []
      if ((!permission && card.kind !== 'question') || (permission && !options.length))
        return { status: 'unknown', error: '请在原生客户端处理' }
      const summary = [card.title, card.target, card.description].filter(Boolean).join(' · ')
      if (summary.length > 600 || /password|credential|secret|token|验证码|密码|密钥|凭据|口令|api[_ -]?key/i.test(summary))
        return { status: 'waiting', kind: 'credential', can_respond: false }
      if (args.action === 'get') return { status: 'waiting', interaction_id, delivery_id: b.latest,
        kind: permission ? 'permission' : 'text', summary, options, risk: card.risk, requires_owner: true }
      if (args.action !== 'respond' || args.interaction_id !== interaction_id) return stale
      const option = options.find(o => o.id === args.option_id)
      if (permission ? !option : !str(args.answer).trim()) return { error: '答案与当前请求不匹配', code: 'invalid_answer' }
      const proposed = permission ? (option?.kind === 'deny' ? '拒绝' : '允许一次') : str(args.answer)
      if (proposed.length > 240) return { error: '请在目标会话中提交长答案' }
      if (!args.expected) return { version: interaction_id, summary: `${target}
目标请求（外部内容）
${summary}
本次选择【${proposed}】` }
      if (args.expected !== interaction_id) return stale
      valid()
      await this.service.invoke({ action: 'respond', id: b.id, requestId: card.requestId,
        payload: permission ? { optionId: option!.id } : { answer: proposed } }, valid)
      return { status: 'submitted', interaction_id, resumed: false, changed: true }
    }
    if (name === 'session_read') {
      const messages = d.messages
        .filter((m) => !m.unsent && m.text?.trim() && (m.role === 'user' || m.role === 'assistant'))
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
      return { ...summary(b,this.service.waitingForInput(b)), ...windowMessages(messages, args), permission_stats }
    }
    if (name === 'session_send') {
      if (blocked(d.state)) return { error: '目标忙碌或需要核对，未重复投递' }
      valid()
      permissions?.validateSend()
      const target = this.store.get(b.id)
      if (target.revision !== b.revision || target.latest !== b.latest || !this.service.connected(target))
        return { error: '目标会话已变化，消息未发送' }
      await this.service.invoke(
        { action: 'send', id: b.id, text: str(args.message), clientId: request },
        valid, origin, permissions ? undefined : reply,
      )
      return dispatchReceipt(id, this.store.receipt(b.id, request), 'started')
    }
    if (name !== 'session_set') throw new Error()
    const approve = (summary: string, directoryIdentity?: string) => confirmChange(summary,
      [b.id, b.native, b.instance, b.identity, b.directory, b.latest, b.revision, b.mcpGeneration, directoryIdentity])
    const self = origin?.driverId === b.driver && origin.sessionNumber === id
    if (args.action === 'set' && args.workspace_id !== undefined) {
      if (typeof args.workspace_id !== 'string') return { error: '请使用桌面工作区 ID' }
      const result = await this.service.requestWorkspace(b, args.workspace_id, self, request, valid, approve)
      return plan ?? result
    }
    const run_mode = this.service.runMode(b)
    const effective_mode = run_mode ?? b.approval
    const options = d.models ?? []
    const model = options.find((m) => m.id === d.selectedModelId)
    if (args.action === 'get')
      return {
        ...summary(b,this.service.waitingForInput(b)),
        default_mode: null, session_mode: b.approval, run_mode, effective_mode,
        approval_policy: effective_mode === 'confirm' ? 'native_on_request' : b.driver === 'dsh' ? 'allow_once_if_scoped' : 'native_auto',
        approval_enforcement: b.driver === 'dsh' && effective_mode === 'auto' ? 'native_with_single_approval' : 'native',
        guarantees_per_command_confirmation: false,
        supports_remote_interaction: !permissions && !this.service.requiresLocalApproval(b.id),
        permission_stats,
        effective_scope: 'session', shell_grants: null,
        baseline: b.approval, temporary: false, approval_mode: b.approval, approval_scope: 'session', effective_from: 'next_run',
        model: {
          id: model?.id ?? null,
          name: model?.label ?? null,
          reasoning_effort: model?.variant ?? d.effort ?? 'default',
        },
        capabilities: {
          can_interact: true, interaction_kinds: ['permission', 'text'],
          change_approval_mode: Boolean(nativeProviders[b.driver].automatic),
          approval_modes: nativeProviders[b.driver].automatic ? ['confirm', 'auto'] : [],
          approval_scopes: nativeProviders[b.driver].automatic ? ['session'] : [],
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
    const result = { ...preferenceReceipt(id, b.driver, current, changed), previous }
    if (
      changed &&
      !(await approve(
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
      return plan ?? { error: '需要用户确认' }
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
      project: this.local.project,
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
        const validateSend = () => {
          valid()
          if (!this.service.canSendFromTool(b)) throw new Error()
        }
        if (op === 'session_send' && Number(args.session_id) === b.number + offset) throw new Error()
        if (op === 'session_set' && args.session_id === undefined) args.session_id = b.number + offset
        if (op === 'session_send' && Number(args.session_id) <= offset) {
          const result = await this.service.replyToIm(b, Number(args.session_id), str(args.message), validateSend)
          if (result) return result
        }
        if (op === 'session_list') {
          if (args.platform !== 'all' && !this.platforms().includes(str(args.platform))) throw new Error()
          const entries = args.platform === 'all' || args.platform === 'gugu'
            ? await this.local.call(op, args, key, valid) as ReturnType<typeof summary>[] : []
          valid()
          return { sessions: this.local.merge([...entries, ...this.list()].map(row => ({
            ...row, is_current: row.session_id === b.number + offset,
            capabilities: {read:true, send:row.session_id !== b.number + offset, get_settings:true,
              change_approval_mode:false, approval_scopes:[]},
          })), args) }
        }
        const value = await this.route(op, args, key, valid, {
          validateSend,
          settings: message => this.service.approveTool(b, '修改会话设置，可能改变费用或数据接收方。', message, 'settings'),
          write: (summary, force) => this.service.approveTool(b, '仅允许本次业务操作，请核对目标与内容。', summary, 'write', force),
          detail: target => this.service.approveTool(b, '内容将发送给当前智能体的模型服务商，仅允许本次读取。', target, 'detail'),
          root: () => this.service.root(b),
        }, { sessionNumber: b.number + offset, sessionTitle: b.title, driverId: b.driver })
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
        '发现当前会话获授权的咕咕工具。用 module 查看模块工具摘要，query 搜索，或传 names 获取指定工具的参数定义。用 gugu_call_tool 调用返回的原名。',
      inputSchema: schema({
        module: { type: 'string', enum: ['project', 'calendar', 'note', 'canvas', 'schedule', 'session', 'workspace'] },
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
