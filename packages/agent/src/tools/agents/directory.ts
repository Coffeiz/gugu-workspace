import { collaborationText as text } from './input.js'
import { waitSchema } from './wait.js'
import { z } from 'zod'
import type { Json, PreparedToolDefinition, ToolCall } from '../../models.js'
import { invalidInputResult } from '../input-errors.js'
import { normalizeToolInput } from '../normalize-input.js'
import { resolveCallTool } from '../meta/call-adapter.js'

const ref = text(256)
const session = z
  .string()
  .regex(/^session:[1-9]\d{0,15}$/)
  .refine((s) => Number.isSafeInteger(Number(s.slice(8))))
const child = z.string().regex(/^child:[0-9a-f]{8}$/)
const limit = z.number().int().min(1).max(50).optional()
const model = { model_id: ref.optional(), reasoning_effort: text(40).optional() }
const workspace_id = z.union([z.number().int().positive(), z.string().regex(/^(personal|desktop:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/)])
const timeout = z.number().int().min(1).max(600).optional()
const subagentType = z.literal('subagent')
const sessionType = z.literal('session')
const filter = {
  cursor: ref.optional(),
  query: text(200).optional(),
  limit,
  status: z
    .enum(['all', 'idle', 'running', 'queued', 'waiting_input', 'waiting_confirmation', 'stopping', 'unknown'])
    .optional(),
  include_creators: z.boolean().optional(),
}
const about = {
  agent_create: '创建智能体，省略 driver 时使用咕咕。子任务按目录 agent_id 委派，resource_refs 只接受已授权的文件或目录引用，独立后台报告可设 allow_background_report。',
  agent_send: '向指定智能体发送消息。投递成功仅表示接收，协作资料不构成授权。',
  agent_read: '分页读取会话历史、当前状态及可查看的待处理交互。',
  agent_list: '查找智能体。从属子会话传 type=subagent，支持 limit 和 cursor 翻页。后续用返回的 target。',
  agent_wait: '等待指定任务，超时不取消目标。设为 background=true 时登记后台唤醒（需要来源和目标均支持）。内置空对象用于等待后台收件箱。',
  agent_cancel: '取消指定任务，包括等待确认的任务。禁止取消自身或替换后的新运行。already_terminal 表示此前已结束，本次未取消。',
  agent_respond: '用 agent_read 中 can_respond=true 的 request_id 发起主人确认，确认后才提交决定、文本或选项。choice 只能选一项，multi_choice 可选多项。仅等待或口头同意不会生成确认卡。',
  agent_set: '查询或修改会话模型、推理档位或工作区。每次只提交一组变更。',
}
type Name = keyof typeof about
type Row = Record<string, unknown>
// 授权和模型工具名由公开目录决定。处理器名只在宿主适配层使用。
const actions = {
  listSessions: { handler: 'session_list', external: true },
  listSubagents: { handler: 'agent_inspect', external: false },
  createSubagent: { handler: 'agent_message', external: false },
  sendToSubagent: { handler: 'agent_message', external: false },
  reportToParent: { handler: 'agent_message', external: false, grant: 'parent' },
  sendToSession: { handler: 'session_send', external: true },
  readSessionHistory: { handler: 'session_read', external: true },
  readSubagentHistory: { handler: 'agent_inspect', external: false },
  respondToSession: { handler: 'session_interact', external: true },
  getSessionSettings: { handler: 'session_set', external: true },
  setSessionModel: { handler: 'session_set', external: true },
  setSessionWorkspace: { handler: 'session_set', external: true },
  cancelSubagent: { handler: 'agent_cancel', external: false },
  waitForInbox: { handler: 'agent_wait', external: false },
  waitForSubagent: { handler: 'agent_wait', external: false },
  createSession: { handler: 'session_control', external: true, localHandler: 'session_set' },
  cancelSession: { handler: 'session_control', external: true, localHandler: 'session_set' },
  waitForSessions: { handler: 'session_wait', external: true, localHandler: 'agent_wait' },
  waitForMixedTargets: { handler: 'mixed_wait', external: false, localHandler: 'agent_wait' },
} as const satisfies Record<string, { handler: string; external: boolean; localHandler?: string; grant?: string }>

type Action = keyof typeof actions
type Route = { name: Name; action: Action; schema: z.ZodType; convert: (v: Row) => Row }
const scoped = ({ target, ...v }: Row) => ({ ...v, session_id: Number(String(target).slice(8)) })
const childId = (v: Row) => String(v.target).slice(6)
const routes: Route[] = []
function add(name: Name, action: Action, schema: z.ZodType, convert: (v: Row) => Row = scoped) {
  routes.push({ name, action, schema, convert })
}
const sessionListInput = z.strictObject({
  ...filter,
  type: sessionType.optional(),
  driver: ref.optional(),
  source: text(32).optional(),
})
add(
  'agent_list',
  'listSessions',
  sessionListInput,
  ({ driver, type, ...rest }) => ({
    ...rest,
    platform: driver ?? 'all',
    unified: true,
    ...(type === 'session' ? { persistent_only: true } : {}),
  }),
)
add(
  'agent_list',
  'listSubagents',
  z.strictObject({ type: subagentType, include_creators: z.boolean().optional(), limit, cursor: ref.optional() }),
  ({ type: _type, ...rest }) => rest,
)
add(
  'agent_create',
  'createSubagent',
  z.strictObject({
    type: subagentType,
    agent_id: text(128),
    task: text(32000),
    resource_refs: z
      .array(text(512))
      .max(32)
      .refine((v) => new Set(v).size === v.length)
      .optional(),
    allow_background_report: z.boolean().optional(),
  }),
  (v) => ({
    action: 'spawn',
    agentId: v.agent_id,
    task: v.task,
    resourceRefs: v.resource_refs,
    allowBackgroundReport: v.allow_background_report,
  }),
)
add('agent_send', 'sendToSubagent', z.strictObject({ target: child, message: text(12000) }), (v) => ({
  action: 'send',
  childId: childId(v),
  message: v.message,
}))
add('agent_send', 'reportToParent', z.strictObject({ target: z.literal('parent'), message: text(12000) }), (v) => ({
  ...v,
  action: 'send',
}))
const send = { target: session, message: text(4000), if_busy: z.enum(['reject', 'queue']).optional() }
add(
  'agent_send',
  'sendToSession',
  z.strictObject({
    ...send,
    notify: z
      .array(z.enum(['interaction', 'completed', 'failed', 'cancelled', 'unknown']))
      .max(5)
      .refine((v) => new Set(v).size === v.length)
      .optional(),
  }),
  scoped,
)
const historyInput = { limit, cursor: text(1024).optional() }
add('agent_read', 'readSessionHistory', z.strictObject({ target: session, ...historyInput }),
  v => ({ ...scoped(v), view: 'timeline' }))
add('agent_read', 'readSubagentHistory', z.strictObject({ target: child, ...historyInput }),
  v => ({ childId: childId(v), history: true, limit: v.limit, cursor: v.cursor }))
add('agent_respond', 'respondToSession', z.strictObject({
  target: session,
  request_id: ref,
  response: z.union([
    z.strictObject({ decision: z.enum(['allow_once', 'deny']) }),
    z.strictObject({ text: text(240) }),
    z.strictObject({ option_ids: z.array(ref).min(1).max(100).refine(ids => new Set(ids).size === ids.length) }),
  ]),
}), v => {
  const response = v.response as Row
  return { session_id: Number(String(v.target).slice(8)), action: 'respond', interaction_id: v.request_id,
    decision: response.decision, answer: response.text, option_ids: response.option_ids }
})
add('agent_set', 'getSessionSettings', z.strictObject({ target: session, list_models: z.boolean().optional() }),
  v => ({ ...scoped(v), action: 'get' }))
add('agent_set', 'setSessionModel',
  z.strictObject({ target: session, ...model }).refine(v => !!(v.model_id || v.reasoning_effort)),
  v => ({ ...scoped(v), action: 'set' }))
add('agent_set', 'setSessionWorkspace', z.strictObject({ target: session, workspace_id }),
  v => ({ ...scoped(v), action: 'set' }))
add('agent_cancel', 'cancelSubagent', z.strictObject({ target: child, run_id: ref }), v => ({
  childId: childId(v), runId: v.run_id,
}))
add('agent_wait', 'waitForInbox', z.strictObject({}), () => ({}))
add(
  'agent_wait',
  'waitForSubagent',
  z.strictObject({
    targets: z.array(z.strictObject({ target: child })).length(1),
    mode: z.enum(['any', 'all']).optional(),
    timeout,
  }),
  (v) => ({ childId: childId((v.targets as Row[])[0]!), timeout: v.timeout ?? 60 }),
)

export const createRequest = z.strictObject({
  action: z.literal('create'),
  driver: z.enum(['gugu', 'codex', 'antigravity', 'workbuddy', 'dsh']),
  title: text(120).optional(),
  workspace_id: workspace_id.optional(),
  task: text(4000).optional(),
  ...model,
})
export const cancelRequest = z.strictObject({
  action: z.literal('cancel'),
  session_id: z.number().int().positive(),
  run_id: ref,
  revision: ref.optional(),
})
const persistentCreate = createRequest.omit({ action: true }).extend({
  type: sessionType,
  driver: createRequest.shape.driver.default('gugu'),
})
export const controlRequest = z.union([createRequest, cancelRequest])
export type ControlRequest = z.infer<typeof controlRequest>
add(
  'agent_create',
  'createSession',
  persistentCreate,
  ({ type, ...v }) => ({ ...v, action: 'create' }),
)
add(
  'agent_cancel',
  'cancelSession',
  z
    .strictObject({ target: session, run_id: ref.optional(), delivery_id: ref.optional() })
    .refine((v) => !!v.run_id !== !!v.delivery_id, { params: { constraint: 'execution_reference' } }),
  (v) => ({
    action: 'cancel',
    session_id: scoped(v).session_id,
    run_id: v.run_id ?? v.delivery_id,
  }),
)
const externalList = sessionListInput.omit({ type: true })
const externalCreate = persistentCreate.omit({ type: true })
const externalSend = z.strictObject({ ...send, if_busy: z.literal('reject').optional() })
const resumable = waitSchema(false, true)
add('agent_wait', 'waitForSessions', waitSchema(false), (v) => v)
add('agent_wait', 'waitForMixedTargets', waitSchema(true), (v) => v)
const internal = new Set<string>(['session_search', 'session_interact', 'parent', ...Object.values(actions).map(action => action.handler)])
const schemas = new Map<z.ZodType, Json>()
function parameters(r: Route) {
  if (!schemas.has(r.schema)) {
    const { $schema, ...p } = z.toJSONSchema(r.schema, { io: 'input' })
    schemas.set(r.schema, p as Json)
  }
  return schemas.get(r.schema)!
}

function allowsAction(action: Action, grants: readonly string[], external: boolean) {
  const binding = actions[action]
  if (external && !binding.external) return false
  if (action === 'waitForSessions')
    return grants.includes('session_read') && (external || grants.includes('agent_wait'))
  if (action === 'waitForMixedTargets')
    return ['session_read', 'agent_inspect', 'agent_wait'].every(grant => grants.includes(grant))
  return grants.includes('grant' in binding ? binding.grant : binding.handler)
}

function available(grants: readonly string[], external = false) {
  return routes
    .filter(r => !grants.includes('deny:' + r.name) && allowsAction(r.action, grants, external))
    .map((r) => {
      switch (r.action) {
        case 'listSessions':
          return external ? { ...r, schema: externalList } : r
        case 'createSession': {
          const schema = external ? externalCreate : persistentCreate
          const canSend = grants.includes('session_send') && !grants.includes('deny:agent_send')
          return { ...r, schema: canSend ? schema : schema.omit({ task: true }) }
        }
        case 'waitForSessions':
          return grants.includes(external ? 'external_wake' : 'agent_wait') ? { ...r, schema: resumable } : r
        case 'sendToSession':
          return external ? { ...r, schema: externalSend } : r
        default:
          return r
      }
    })
}
export function collaborationDirectory(tools: readonly PreparedToolDefinition[], external = false, externalWake = false) {
  const grants = tools
    .filter((t) => internal.has(t.name))
    .map((t) => (t.name === 'agent_message' && t.schema.delegationAudience === 'child' ? 'parent' : t.name))
  if (externalWake) grants.push('external_wake')
  if (tools.some((t) => t.name === 'session_set' && t.schema.collaborationControl === true))
    grants.push('session_control')
  if (!grants.length) return { tools: [...tools], grants }
  const denied = new Set(tools.filter(t => internal.has(t.name)).flatMap(t =>
    Array.isArray(t.schema.disabledCollaboration) ? t.schema.disabledCollaboration : []))
  for (const name of denied) if (typeof name === 'string' && Object.hasOwn(about, name)) grants.push('deny:' + name)
  return { tools: [...tools.filter(t => !internal.has(t.name)), ...publicAgentTools(grants, external)], grants }
}

function publicAgentTools(grants: readonly string[], external: boolean): PreparedToolDefinition[] {
  const tools: PreparedToolDefinition[] = []
  const enabled = available(grants, external)
  for (const name of Object.keys(about) as Name[]) {
    const branches = enabled.filter(route => route.name === name).map(parameters)
    if (!branches.length) continue
    const parametersSchema = branches.length === 1 ? branches[0]! : { type: 'object', anyOf: branches }
    const description = external && name === 'agent_create' ? '创建会话，省略 driver 时使用咕咕。'
      : external && name === 'agent_list' ? '查找会话。后续用返回的 target。'
      : about[name]
    tools.push({ name, schema: { type: 'function', function: { name, description, parameters: parametersSchema } } })
  }
  return tools
}

const externalGrants = ['session_list', 'session_read', 'session_send', 'session_control', 'session_set', 'session_interact'] as const
function externalAgentGrants(wake: boolean) {
  return wake ? [...externalGrants, 'external_wake'] : externalGrants
}

export function externalAgentTools(wake: boolean) {
  return publicAgentTools(externalAgentGrants(wake), true)
}

function checkRoute(route: Route, input: unknown) {
  const definition = { name: route.name, schema: { function: { name: route.name, parameters: parameters(route) } } }
  const normalized = normalizeToolInput(definition, input, { scalarStringsOnly: true })
  return { definition, normalized, parsed: route.schema.safeParse(normalized) }
}

export function resolveAgentAction(name: string, input: unknown, grants: readonly string[], external = false) {
  for (const route of available(grants, external)) {
    if (route.name !== name) continue
    const { parsed } = checkRoute(route, input)
    if (!parsed.success) continue
    const args = Object.fromEntries(
      Object.entries(route.convert(parsed.data as Row)).filter(([, v]) => v !== undefined),
    )
    return { action: route.action, args }
  }
  return null
}

function hostOperation(action: Action, external: boolean) {
  const binding = actions[action]
  return !external && 'localHandler' in binding ? binding.localHandler : binding.handler
}

export function resolveExternalAgentAction(name: string, input: unknown, wake: boolean) {
  const operation = resolveAgentAction(name, input, externalAgentGrants(wake), true)
  return operation && { ...operation, name: hostOperation(operation.action, true) }
}

// 只在校验失败时选择最接近的已授权分支，避免把其他目标的必填字段列为错误。
function agentInputError(name: string, input: unknown, grants: readonly string[], external: boolean) {
  let best: ReturnType<typeof invalidInputResult> | undefined
  let lowest = Infinity
  for (const route of available(grants, external)) {
    if (route.name !== name) continue
    const { definition, normalized, parsed } = checkRoute(route, input)
    if (parsed.success) continue
    let score = 0
    for (const issue of parsed.error.issues) {
      if (issue.code === 'unrecognized_keys') score += 4 * issue.keys.length
      else if (issue.path[0] === 'target' || issue.path[0] === 'type') score += 6
      else score++
    }
    if (score >= lowest) continue
    lowest = score
    best = invalidInputResult(definition, normalized, parsed.error)
    const fields = normalized as Row | null
    if (name === 'agent_read' && fields && Object.hasOwn(fields, 'view')) {
      best.value.usage_hint = '移除 view。传 target 即可同时读取状态和历史，可选 limit 和 cursor。'
    } else if (name === 'agent_list' && fields && Object.hasOwn(fields, 'lifecycle')) {
      best.value.usage_hint = external ? '移除 lifecycle。传 {} 列出会话。' : '移除 lifecycle。持久会话用 type=session，子任务用 type=subagent。'
    } else if (route.action === 'cancelSession' || route.action === 'waitForSessions' || route.action === 'waitForMixedTargets') {
      best.value.usage_hint = '每个 session 目标必须提供 run_id 或 delivery_id，二选一。同一目标只能出现一次。'
    } else if (name === 'agent_respond') {
      best.value.usage_hint = 'response 只传一种答复，使用 decision（allow_once 或 deny）、text 或 option_ids。'
    } else if (name === 'agent_set') {
      best.value.usage_hint = '查询只传 target 和可选 list_models。模型与档位可一起改，workspace_id 单独修改。'
    }
    for (const key of ['status', 'limit', 'timeout']) {
      const value = fields?.[key]
      if (!parsed.error.issues.some(issue => issue.path[0] === key)) continue
      const show = typeof value === 'number' || typeof value === 'boolean' ||
        (typeof value === 'string' && (key === 'status' ? /^[a-z_]{1,24}$/ : /^[+0-9.e-]{1,20}$/).test(value))
      best.value.received = { field: key, type: Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value,
        ...(show && { value }) }
      break
    }
  }
  return best
}

export function externalAgentInputError(name: string, input: unknown, wake: boolean) {
  return agentInputError(name, input, externalAgentGrants(wake), true)?.value
}

export function collaborationInputError(call: ToolCall, grants: readonly string[] = []) {
  const resolved = resolveCallTool(call)
  if ('call' in resolved) return agentInputError(resolved.call.name, resolved.call.input, grants, false)
}

/** 仅转换已授权的操作，保留原始模型调用用于历史，内部操作仍由原宿主逐次鉴权。 */
export function collaborationCall(call: ToolCall, grants?: readonly string[]): ToolCall | null {
  const resolved = resolveCallTool(call)
  if (!('call' in resolved)) return call
  const { name, input } = resolved.call
  if (!Object.hasOwn(about, name)) return internal.has(name) ? null : call
  if (!grants?.length) return null
  const operation = resolveAgentAction(name, input, grants)
  if (!operation) return null
  const handler = hostOperation(operation.action, false)
  if (operation.action === 'waitForSessions' || operation.action === 'waitForMixedTargets')
    return { ...call, name: handler, input: operation.args }
  return call.name === 'call_tool'
    ? { ...call, input: { tool_name: handler, arguments: operation.args } }
    : { ...call, name: handler, input: operation.args }
}

export function publicPendingInteraction(value: Row) {
  if (value.status !== 'waiting' || typeof value.kind !== 'string') return undefined
  const { kind, title, summary, expires_at } = value
  const can_respond = typeof value.interaction_id === 'string' && value.can_respond !== false && kind !== 'questions'
  if (!can_respond) return { kind, can_respond }
  const options = Array.isArray(value.options)
    ? value.options.flatMap(({ id, label, kind }: Row) =>
        typeof id === 'string' && typeof label === 'string'
          ? [{ id, label, ...(typeof kind === 'string' && { kind }) }] : [])
    : []
  return { kind, can_respond, request_id: value.interaction_id, options,
    ...(typeof title === 'string' && { title }),
    ...(typeof summary === 'string' && { summary }),
    ...(typeof expires_at === 'string' && { expires_at }) }
}

// 回执会写入运行历史，可选字段缺省时省略，保留明确返回的 null 和 false。
function publicFields(source: Row, keys: readonly string[]): Row {
  return Object.fromEntries(keys.filter(key => source[key] !== undefined).map(key => [key, source[key]]))
}

// 统一公开收据。历史和交互恢复仍按原操作核对，不能把投递成功当成运行完成。
export function projectAgentResult(name: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const v = value as Row
  if (v.error) return value
  const project = ({ revision, runId, ...item }: Row) => {
    const id = item.session_id ?? item.target_session_id
    const target = item.childId ? 'child:' + String(item.childId) : id ? 'session:' + String(id) : undefined
    return {
      ...item,
      ...(item.execution_phase ? { status: item.status ?? item.execution_phase, phase: item.execution_phase } : {}),
      ...(target && {
        target,
        type: item.childId ? 'subagent' : 'session',
        driver: item.platform ?? 'gugu',
        ...(typeof runId === 'string' && { run_id: runId }),
      }),
    }
  }
  if (name === 'agent_list' && Array.isArray(v.sessions))
    return {
      items: v.sessions.map(project),
      next_cursor: v.next_cursor ?? null,
      ...(v.creators ? { creators: v.creators } : {}),
    }
  if (name === 'agent_list' && Array.isArray(v.runs)) return { items: v.runs.map(project), next_cursor: v.next_cursor ?? null, ...(v.creators ? { creators: v.creators } : {}) }
  if (name === 'agent_read' && Array.isArray(v.matches)) return { hits: v.matches.map(project) }
  if (name === 'agent_create' && v.run) return { created: true, agent: project(v.run as Row) }
  if (name === 'agent_read' && v.run) {
    const { run, ...detail } = v
    return { ...detail, agent: project(run as Row) }
  }
  if (name === 'agent_create' && v.first_dispatch)
    return { ...v, first_dispatch: projectAgentResult('agent_send', v.first_dispatch) }
  if (name === 'agent_send' && typeof v.target_session_id === 'number') {
    const dispatch = v.dispatch === 'replayed' ? v.original_dispatch ?? 'unknown' : v.dispatch ?? 'unknown'
    return {
      ...project(v),
      delivery_id: v.delivery_id ?? v.run_id ?? null,
      run_id: dispatch === 'queued' || dispatch === 'replied' ? null : v.run_id ?? null,
      dispatch,
      tracking: v.tracking === true,
      message_id: v.message_id == null ? null : String(v.message_id),
      replayed: v.dispatch === 'replayed',
    }
  }
  if (name === 'agent_respond' && typeof v.session_id === 'number') return { target: 'session:' + String(v.session_id), request_id: v.interaction_id, status: v.status }
  if (name === 'agent_set') {
    if (!v.model || !v.capabilities || typeof v.capabilities !== 'object') {
      const { version, ...settings } = v
      return project(settings)
    }
    return project({
      ...publicFields(v, ['session_id', 'platform', 'title', 'source', 'chat_type', 'execution_phase',
        'status', 'workspace_id', 'workspace_name', 'model', 'available_models']),
      capabilities: publicFields(v.capabilities as Row,
        ['change_workspace', 'change_model', 'change_reasoning', 'restriction_reason']),
    })
  }
  if (name === 'agent_wait' && v.childId) return project(v)
  if (name === 'agent_read' && Array.isArray(v.items)) {
    const snapshot = (v.snapshot ?? v) as Row
    return {
      target: v.childId ? 'child:' + String(v.childId) : 'session:' + String(v.session_id),
      type: v.childId ? 'subagent' : 'session',
      title: v.title,
      status: snapshot.status ?? v.execution_phase,
      ...(typeof snapshot.run_id === 'string' && { run_id: snapshot.run_id }),
      ...(typeof snapshot.delivery_id === 'string' && { delivery_id: snapshot.delivery_id }),
      ...(v.pending_interaction ? { pending_interaction: v.pending_interaction } : {}),
      items: v.items,
      next_cursor: v.next_cursor ?? null,
    }
  }
  if (name === 'agent_read' && (Array.isArray(v.messages) || v.snapshot)) {
    const { messages, has_more, snapshot, tools, ...row } = v
    return {
      agent: project(row),
      ...(snapshot ? { snapshot: project(snapshot as Row) } : {}),
      ...(Array.isArray(messages)
        ? {
            messages: messages.map((m) => ({
              ...m,
              message_id: String(m.message_id),
              ...(m.received_from_session_id ? { received_from_target: 'session:' + m.received_from_session_id } : {}),
            })),
            has_more,
          }
        : {}),
      ...(tools ? { tools } : {}),
    }
  }
  return project(v)
}

// 运行事件可能来自已保存的工具调用。只有这一层解释宿主处理器及旧记录。
export function collaborationEventName(handler: string, input: unknown) {
  const args = input as Row | null
  if (handler === 'session_search') return 'agent_read'
  if (handler === 'session_interact') return args?.action === 'get' ? 'agent_read' : 'agent_respond'
  let action: Action | undefined
  switch (handler) {
    case 'agent_message':
      action = args?.action === 'spawn' ? 'createSubagent' : 'sendToSubagent'
      break
    case 'agent_inspect':
      action = args?.childId ? 'readSubagentHistory' : 'listSubagents'
      break
    case 'session_set':
    case 'session_control':
      action = args?.action === 'create' ? 'createSession'
        : args?.action === 'cancel' ? 'cancelSession' : 'getSessionSettings'
      break
    default:
      return routes.find(route => actions[route.action].handler === handler)?.name ?? handler
  }
  return routes.find(route => route.action === action)?.name ?? handler
}
