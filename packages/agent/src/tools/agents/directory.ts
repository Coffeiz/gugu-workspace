import { agentUsageDescription, agentUsageInputSchema } from './usage.js'
import { transferDescription, transferItems } from '../../attachments/transfer.js'
import { agentFields, delegationReceipt, nextAgentAction } from './receipt.js'
import { publicRunFailure } from '@gugu/model-gateway/run-failure'
import { approveBatchWrite } from '../confirmation.js'
import { collaborationText as text, sessionAnswers } from './input.js'
import { waitSchema, waitTimeout } from './wait.js'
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
const readLimit = z.number().int().min(1).max(20).optional()
const model = { model_id: ref.optional(), reasoning_effort: text(40).optional() }
const workspace_id = z.union([z.number().int().positive(), z.string().regex(/^(personal|desktop:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/)])
const subagentType = z.literal('subagent')
const sessionType = z.literal('session')
const filter = {
  cursor: ref.optional(),
  query: text(200).optional(),
  limit,
  status: z
    .enum(['all', 'idle', 'running', 'queued', 'waiting_input', 'waiting_confirmation', 'stopping', 'unknown', 'failed'])
    .optional(),
  include_creators: z.boolean().optional(),
  include_models: z.boolean().optional(),
}
const waitExample = { targets: [{ target: 'session:42', delivery_id: '<投递编号>' }] }
const waitBatch = { targets: [...waitExample.targets, { target: 'session:42', delivery_id: '<另一投递编号>' }], mode: 'all' }
const waitGuide = `单任务也用 targets 数组。顶层 timeout 为 1–600 整数秒，默认 600，超时不取消任务。单条 ${JSON.stringify(waitExample)}，多条 ${JSON.stringify(waitBatch)}。编号取自实际派单收据。`
const listGuide = '会话摘要默认每页 10 条，按 driver、query 或 status=failed 筛选。用 next_cursor 续查，只使用返回的 target。'
const externalReadGuide = '只查待答用 target 和 view=interaction，不带分页参数。待答看 pending_interaction，status 表示运行状态。按轮次分页读取历史、状态和交互，统一返回 rounds 与 tool_summary，limit 计轮次数，默认 5、上限 20；每轮含 messages 与 tool_summary，不逐条返回工具；单条正文上限 4000 字。所有时间字段（created_at/sent_at/updated_at/observed_at/started_at/ended_at）均为 UTC（ISO 8601 Z），展示给用户前请按本地时区换算。tool_summary 中 elapsed_ms（累计）、wall_ms（墙钟）与 started_at/ended_at 仅在有实测数据时返回，缺失时省略（不以 0 冒充）。失败时查看 failure；单查某轮时传 target 和 delivery_id 或 run_id，查看 snapshot.failure。cursor 只传返回的 next_cursor（更早轮次）或 next_content_cursor（同一条外部消息的后续正文）。content_tail 为末尾预览。'
const about = {
  agent_create: '创建智能体，批量持久会话用 type=session 和 items（1–8 项），省略 driver 时使用咕咕。子任务按目录 agent_id 委派，resource_refs 使用本轮用户附带的文件引用键，不能用裸路径或会话 ID，独立后台报告可设 allow_background_report。',
  agent_send: `向智能体派单或回报。${transferDescription}，任一不可用则不发送。回报用 if_busy=queue。reported 仅表示内部收件，无需等待。回报仅交给派单会话，由咕咕汇总，不直接发送到 IM。派单后需要结果用 agent_wait 登记后台等待；要对方主动回报，在 message 里写明回报方式。`,
  agent_read: '只查待答用 target 和 view=interaction，不带分页参数。待答看 pending_interaction，status 表示运行状态。按轮次分页读取历史、状态和交互（内置咕咕、外部会话和 child: 子智能体均统一返回 rounds 与 tool_summary，limit 计轮次数，默认 5、上限 20；每轮含 messages 与 tool_summary，不逐条返回工具；单条正文上限 4000 字）。所有时间字段（created_at/sent_at/updated_at/observed_at/started_at/ended_at）均为 UTC（ISO 8601 Z），展示给用户前请按本地时区换算。tool_summary 中 elapsed_ms（累计）、wall_ms（墙钟）与 started_at/ended_at 仅在有实测数据时返回，缺失时省略（不以 0 冒充）。失败时查看 failure；session: 目标单查某轮时传 target 和 delivery_id 或 run_id，child: 目标可传可选 run_id 过滤指定执行（查不到时返回 stale: true）。cursor 只传返回的 next_cursor（更早轮次）或 next_content_cursor（同一条外部消息的后续正文）。content_tail 为末尾预览。',
  agent_list: listGuide + '传 include_creators=true 查看可创建驱动，叠加 include_models=true 按需返回各驱动的 default_model_id 与 available_models。子任务只传 type=subagent 和可选 include_creators、limit、cursor，按返回的 status 判断失败。',
  agent_wait: '登记后台等待（1–8 个 target，mode=any/all）后回执标明已登记：请直接向用户汇报当前进展并结束本轮回复，不要再次调用 agent_wait 或 agent_read 查看同一目标；回执到达后自动唤醒续跑。目标已结束或需审批时直接返回当前结果。不等就结束本轮则对方产出不会自动回到本会话。无法登记时用 agent_read 查询。内置空对象用于等待后台收件箱。',
  agent_cancel: '必填 target。会话另传 delivery_id 撤回排队项，或传 run_id 停止运行，二选一：撤回排队项返回 state: removed，此前已结束返回 state: already_terminal。子任务传 run_id 请求停止当前执行，回执返回 status: cancelling，需再用 agent_read 核对最终 status: cancelled。',
  agent_respond: '用 agent_read 中 can_respond=true 的 request_id 提交答复。普通问答遵循来源权限，权限请求须经主人确认。response 仅选一种：权限用 decision，文本用 text，choice 每步只给一个当前编号，multi_choice 可给多个，均用 option_ids，多题用 answers 数组，按原顺序每题传 question_id 和 option_ids 或 text。按 response_format 作答，逐步选择后查看新请求，结果未知不重发。',
  agent_set: 'interaction_kinds 仅表示可回答类型，主动提问看 question_initiation，unknown 须由目标确认。查询交互能力、查看或修改模型、推理档位、工作区或重命名（title，1–200 字符且不能与模型/工作区混传；IM 来源的内置会话不支持改名，外部会话回传 title_sync）。每次只提交一组变更。回答问题用 agent_respond。',
  agent_usage: agentUsageDescription,
}
type Name = keyof typeof about
type Row = Record<string, unknown>
// 授权和模型工具名由公开目录决定。处理器名只在宿主适配层使用。
const actions = {
  listSessions: { handler: 'agent_list', external: true },
  listSubagents: { handler: 'agent_inspect', external: false },
  createSubagent: { handler: 'agent_message', external: false },
  sendToSubagent: { handler: 'agent_message', external: false },
  reportToParent: { handler: 'agent_message', external: false, grant: 'parent' },
  sendToSession: { handler: 'agent_send', external: true },
  readSessionHistory: { handler: 'agent_read', external: true },
  readSubagentHistory: { handler: 'agent_inspect', external: false },
  respondToSession: { handler: 'session_interact', external: true },
  getSessionSettings: { handler: 'agent_set', external: true },
  setSessionModel: { handler: 'agent_set', external: true },
  setSessionWorkspace: { handler: 'agent_set', external: true },
  renameSession: { handler: 'agent_set', external: true },
  cancelSubagent: { handler: 'agent_cancel', external: false },
  waitForInbox: { handler: 'agent_wait', external: false },
  waitForSubagent: { handler: 'agent_wait', external: false },
  createSession: { handler: 'session_control', external: true, localHandler: 'agent_set' },
  cancelSession: { handler: 'session_control', external: true, localHandler: 'agent_set' },
  waitForSessions: { handler: 'session_wait', external: true, localHandler: 'agent_wait' },
  waitForMixedTargets: { handler: 'mixed_wait', external: false, localHandler: 'agent_wait' },
  getAgentUsage: { handler: 'agent_usage', external: false },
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
    limit: rest.limit ?? 10,
    driver: driver ?? 'all',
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
add('agent_send', 'sendToSubagent', z.strictObject({ target: child, message: text(32000), items: transferItems.optional() }), (v) => ({
  action: 'send',
  childId: childId(v),
  message: v.message,
  ...(v.items ? { items: v.items } : {}),
}))
add('agent_send', 'reportToParent', z.strictObject({ target: z.literal('parent'), message: text(32000), items: transferItems.optional() }), (v) => ({
  ...v,
  action: 'send',
}))
const send = { target: session, items: transferItems.optional(), message: text(32000), if_busy: z.enum(['reject', 'queue']).optional() }
add('agent_send', 'sendToSession', z.strictObject(send), scoped)
const historyInput = { limit: readLimit, cursor: text(1024).optional() }
add('agent_read', 'readSessionHistory', z.strictObject({ target: session, ...historyInput }),
  v => ({ ...scoped(v), view: 'timeline' }))
add('agent_read', 'readSessionHistory', z.strictObject({ target: session, view: z.literal('interaction') }), scoped)
// 精确查某次投递只读状态，不把最新一轮的历史拼到旧回执上。
for (const field of ['delivery_id', 'run_id'] as const)
  add('agent_read', 'readSessionHistory', z.strictObject({ target: session, [field]: ref, limit: readLimit }),
    v => ({ ...scoped({ target: v.target, [field]: v[field] }), view: 'status' }))
add('agent_read', 'readSubagentHistory', z.strictObject({ target: child, ...historyInput, run_id: ref.optional() }),
  v => ({ childId: childId(v), history: true, limit: v.limit, cursor: v.cursor, ...(v.run_id ? { runId: v.run_id } : {}) }))
add('agent_respond', 'respondToSession', z.strictObject({
  target: session,
  request_id: ref,
  response: z.union([
    z.strictObject({ decision: z.enum(['allow_once', 'deny']) }),
    z.strictObject({ text: text(240) }),
    z.strictObject({ answers: sessionAnswers }),
    z.strictObject({ option_ids: z.array(ref).min(1).max(100).refine(ids => new Set(ids).size === ids.length, { params: { constraint: 'unique_options' } }) }),
  ]),
}), v => {
  const response = v.response as Row
  return { session_id: Number(String(v.target).slice(8)), action: 'respond', interaction_id: v.request_id,
    decision: response.decision, answer: response.text, option_ids: response.option_ids, answers: response.answers }
})
add('agent_set', 'getSessionSettings', z.strictObject({ target: session, list_models: z.boolean().optional() }),
  v => ({ ...scoped(v), action: 'get' }))
add('agent_set', 'setSessionModel',
  z.strictObject({ target: session, ...model }).refine(v => !!(v.model_id || v.reasoning_effort)),
  v => ({ ...scoped(v), action: 'set' }))
add('agent_set', 'setSessionWorkspace', z.strictObject({ target: session, workspace_id }),
  v => ({ ...scoped(v), action: 'set' }))
add('agent_set', 'renameSession', z.strictObject({ target: session, title: text(200) }),
  v => ({ ...scoped(v), action: 'rename' }))
add('agent_usage', 'getAgentUsage', agentUsageInputSchema, v => v)
add('agent_cancel', 'cancelSubagent', z.strictObject({ target: child, run_id: ref }), v => ({
  childId: childId(v), runId: v.run_id,
}))
add('agent_wait', 'waitForInbox', z.strictObject({}), () => ({}))
add(
  'agent_wait',
  'waitForSubagent',
  z.strictObject({
    targets: z.array(z.strictObject({ target: child, run_id: z.string().uuid().optional() })).length(1),
    mode: z.enum(['any', 'all']).optional(),
    timeout: waitTimeout,
  }),
  (v) => {
    const target = (v.targets as Row[])[0]!
    return { childId: childId(target), ...(v.timeout !== undefined && { timeout: v.timeout }), ...(typeof target.run_id === 'string' && { runId: target.run_id }) }
  },
)

export const knownAgentDrivers = ['gugu', 'codex', 'antigravity', 'workbuddy', 'dsh', 'minimax'] as const

export const createRequest = z.strictObject({
  action: z.literal('create'),
  driver: z.enum(knownAgentDrivers),
  title: text(120).optional(),
  workspace_id: workspace_id.optional(),
  task: text(32000).optional(),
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
const createItem = persistentCreate.omit({ type: true })
const batch = (item: z.ZodType) => z.strictObject({ items: z.array(item).min(1).max(8) })
const createBatch = z.strictObject({ action: z.literal('create'), items: z.array(createItem).min(1).max(8) })
export const controlRequest = z.union([createRequest, createBatch, cancelRequest])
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
const createSchemas = [false, true].map(external => [false, true].map(canSend => {
  const item = canSend ? createItem : createItem.omit({ task: true })
  const many = batch(item)
  return external ? z.union([item, many]) : z.union([item.extend({ type: sessionType }), many.extend({ type: sessionType })])
}))
add('agent_wait', 'waitForSessions', waitSchema(false), (v) => v)
add('agent_wait', 'waitForMixedTargets', waitSchema(true), (v) => v)
// 旧会话工具名已统一到 agent_*，出现在协作调用里一律拒绝，避免透传到执行端。
const legacyNames = new Set<string>(['session_list', 'session_read', 'session_send', 'session_set'])
const internal = new Set<string>(['session_interact', 'parent', ...Object.values(actions).map(action => action.handler), ...legacyNames])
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
    return grants.includes('agent_read') && grants.includes(external ? 'external_wake' : 'agent_wait')
  if (action === 'waitForMixedTargets')
    return ['agent_read', 'agent_inspect', 'agent_wait'].every(grant => grants.includes(grant))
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
          const canSend = grants.includes('agent_send') && !grants.includes('deny:agent_send')
          return { ...r, schema: createSchemas[Number(external)]![Number(canSend)]! }
        }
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
  if (tools.some((t) => t.name === 'agent_set' && t.schema.collaborationControl === true))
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
      .flatMap(p => p && typeof p === 'object' && !Array.isArray(p) && !p.properties && Array.isArray(p.anyOf) ? p.anyOf : [p])
    if (!branches.length) continue
    const parametersSchema = branches.length === 1 ? branches[0]! : { type: 'object', anyOf: branches }
    const description = name === 'agent_wait' && enabled.some(r => r.action === 'waitForSessions')
      ? waitGuide + (external ? '每项用 delivery_id 或 run_id，二选一。回执标明 registered 即已登记后台等待：请直接向用户汇报当前进展并结束本轮回复，不要再次调用 agent_wait 或 agent_read 查看同一目标。' : about.agent_wait)
      : name === 'agent_send' && enabled.some(r => r.action === 'sendToSubagent')
        ? about.agent_send + '同一父会话复用 child: 目标，运行中追加，已完成则续聊并返回新 run_id。'
      : name === 'agent_read' && enabled.some(r => r.action === 'readSubagentHistory')
        ? about.agent_read + 'child: 目标支持 target 与可选 limit、cursor、run_id，不传 delivery_id。'
      : external && name === 'agent_create' ? '创建会话，批量用 items（1–8 项），省略 driver 时使用咕咕。'
      : external && name === 'agent_list' ? listGuide + '消息用 agent_read，设置用 agent_set 传 target 查询。'
      // 外部会话不承载子智能体，描述里不暴露 child: 目标与子任务筛选。
      : external && name === 'agent_read' ? externalReadGuide
      : about[name]
    tools.push({ name, schema: { type: 'function', function: { name, description, parameters: parametersSchema } } })
  }
  return tools
}

const externalGrants = ['agent_list', 'agent_read', 'agent_send', 'session_control', 'agent_set', 'session_interact'] as const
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
  const enabled = available(grants, external)
  const misplaced = name === 'agent_wait' && input && typeof input === 'object'
    && ['target', 'delivery_id', 'run_id'].some(key => Object.hasOwn(input, key))
    && enabled.some(route => route.action === 'waitForSessions')
  for (const route of enabled) {
    if (route.name !== name || (misplaced && route.action !== 'waitForSessions')) continue
    const { definition, normalized, parsed } = checkRoute(route, input)
    if (parsed.success) continue
    // 多项等待或会话引用不能匹配单个子任务分支，避免误报只能等待一项。
    const targets = (normalized as Row | null)?.targets
    if (route.action === 'waitForSubagent' && grants.includes('agent_read') && Array.isArray(targets)
      && (targets.length > 1 || targets.some(item => typeof item?.target === 'string' && item.target.startsWith('session:')))) continue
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
    if (misplaced) {
      best.value.usage_hint = '请把顶层的 target 和 delivery_id 或 run_id 移到 targets 数组的同一项中。即使只等待一个任务也需要数组。'
      best.value.example = waitExample
    } else if (route.action === 'readSubagentHistory' && typeof fields?.target === 'string' && fields.target.startsWith('child:')) {
      if (child.safeParse(fields.target).success) best.value.example = { target: fields.target }
      best.value.usage_hint = '读取子任务传 target 和可选 limit、cursor、run_id。移除 delivery_id 和 view。'
    } else if (route.action === 'listSubagents' && fields?.type === 'subagent') {
      best.value.example = { type: 'subagent' }
      best.value.usage_hint = '列出子任务只传 type=subagent 和可选 include_creators、limit、cursor。移除 status，按返回状态筛选。'
    } else if (name === 'agent_read' && fields && Object.hasOwn(fields, 'view')) {
      best.value.usage_hint = '只查待答用 target 和 view=interaction。移除 view 后传 target 读取历史，可选 limit 和 cursor。单查某轮状态时只追加 delivery_id 或 run_id。'
    } else if (name === 'agent_list' && fields && Object.hasOwn(fields, 'lifecycle')) {
      best.value.usage_hint = external ? '移除 lifecycle。传 {} 列出会话。' : '移除 lifecycle。持久会话用 type=session，子任务用 type=subagent。'
    } else if (route.action === 'cancelSession') {
      best.value.usage_hint = 'session 目标必须提供 run_id 或 delivery_id，二选一。'
    } else if (route.action === 'waitForSessions' || route.action === 'waitForMixedTargets') {
      best.value.usage_hint = '每项 session 必须提供 run_id 或 delivery_id，二选一。同一会话可等待不同执行编号，同一子任务只能出现一次。'
    } else if (name === 'agent_respond') {
      best.value.usage_hint = 'response 只传一种答复，使用 decision（allow_once 或 deny）、text、option_ids 或 answers。'
    } else if (name === 'agent_set') {
      best.value.usage_hint = '查询只传 target 和可选 list_models。模型与档位可一起改，workspace_id 单独修改。'
    } else if (name === 'agent_create') {
      best.value.usage_hint = external
        ? '单条创建传 driver/title/task/workspace_id/model_id/reasoning_effort；批量创建传 items（1–8 项）。driver、title、task 不能与 items 同时使用。'
        : '三种合法形态互斥：① 单条会话 {type:"session", driver, title, task}；② 批量会话 {type:"session", items:[{driver, title, task}]}；③ 子智能体 {type:"subagent", agent_id, task}。driver、title、task 不能与 items 同时使用。'
      best.value.example = external
        ? { driver: 'codex', title: '会话标题', task: '任务说明' }
        : { type: 'session', driver: 'codex', title: '会话标题', task: '任务说明' }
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
  // 协作调用统一归一为处理器直连形态：公开工具名与处理器名不同，不能留在 call_tool 包装里让下游按注册表查公开名。
  return { ...call, name: handler, input: operation.args }
}

export function publicPendingInteraction(value: Row) {
  if (value.status !== 'waiting' || typeof value.kind !== 'string') return undefined
  const { kind, title, summary, expires_at } = value
  const can_respond = typeof value.interaction_id === 'string' && value.can_respond !== false
  if (!can_respond) return { kind, can_respond }
  const choices = (q: Row, multiple: boolean) => {
    const options = Array.isArray(q.options) ? q.options.flatMap(({id,label,control}: Row) =>
      typeof id === 'string' && typeof label === 'string'
        ? [{ id, label, ...((control === 'submit' || control === 'skip' || control === 'cancel' || control === 'reply_in_chat') && { control }) }] : []) : []
    return { options, selection_mode: multiple ? 'multiple' : options.length ? 'single' : 'text',
      max_selections: multiple ? options.length : Math.min(1, options.length) }
  }
  const base = { kind, can_respond, request_id: value.interaction_id }
  const text = { text: '<答复>' }
  const selection = { option_ids: ['<当前选项ID>'] }
  if (kind === 'questions') {
    if (!Array.isArray(value.questions) || !value.questions.length) return { kind, can_respond: false }
    const questions = value.questions.map((q: Row) => ({
      id: q.id, title: q.title, ...(typeof q.body === 'string' && { body: q.body }),
      ...choices(q, q.selection_mode === 'multiple'), allow_custom_answer: q.allow_custom_answer !== false,
    }))
    return { ...base, questions, response_format: { answers: questions.map(q => ({
      question_id: q.id, ...(q.options.length ? selection : text),
    })) } }
  }
  const permission = kind === 'permission'
  return { ...base, ...(permission ? { response_format: { decision: '<主人决定>' }, allowed_decisions: ['allow_once', 'deny'] } : {
      ...choices(value, kind === 'multi_choice'), response_format: kind === 'text' ? text : selection,
      ...(value.stepwise === true && { stepwise: true }),
      ...(typeof value.selected === 'string' && { selected: value.selected }),
      ...(typeof value.allow_custom_answer === 'boolean' && { allow_custom_answer: value.allow_custom_answer }),
    }),
    ...(typeof title === 'string' && { title }),
    ...(typeof summary === 'string' && { summary }),
    ...(typeof expires_at === 'string' && { expires_at }) }
}

// 回执会写入运行历史，可选字段缺省时省略，保留明确返回的 null 和 false。
function publicFields(source: Row, keys: readonly string[]): Row {
  return Object.fromEntries(keys.filter(key => source[key] !== undefined).map(key => [key, source[key]]))
}

// 统一公开收据。历史和交互恢复仍按原操作核对，不能把投递成功当成运行完成。
export function projectAgentResult(name: string, value: unknown, input?: unknown): unknown {
  if (name === 'agent_usage' || !Object.hasOwn(about, name)) return value
  const result = projectReceipt(name, value, input)
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result
  const row = agentFields(result as Row)
  return { ...row, next_action: row.next_action || nextAgentAction(name, row) }
}

function projectReceipt(name: string, value: unknown, input?: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const v = value as Row
  if (v.error) return value
  const project = ({ revision, runId, ...item }: Row) => {
    const id = item.session_id ?? item.target_session_id
    const target = item.childId ? 'child:' + String(item.childId) : id ? 'session:' + String(id) : undefined
    return {
      ...agentFields(item),
      ...(item.execution_phase ? { status: item.status ?? item.execution_phase, phase: item.execution_phase } : {}),
      ...(target && {
        target,
        type: item.childId ? 'subagent' : 'session',
        driver: item.driver ?? item.platform ?? (item.agent as Row | undefined)?.driver ?? 'gugu',
        ...(typeof runId === 'string' && { run_id: runId }),
      }),
    }
  }
  if (name === 'agent_list' && Array.isArray(v.sessions))
    return {
      // 分页及权限判断使用完整目录。仅在交给模型时投影摘要，避免每行重复发送设置与能力详情。
      items: v.sessions.map((session: Row) => {
        const row = project(session)
        const capabilities = session.capabilities as Row | undefined
        return {
          ...publicFields(row, ['target', 'type', 'title', 'driver', 'source', 'chat_type', 'is_current',
            'status', 'phase', 'updated_at', 'workspace_id', 'workspace_name', 'queued_count', 'run_id', 'delivery_id']),
          ...(capabilities && { capabilities: publicFields(capabilities, ['send', 'send_availability', 'queue_supported', 'rename']) }),
        }
      }),
      ...(v.observed_at ? { observed_at: v.observed_at } : {}),
      next_cursor: v.next_cursor ?? null,
      ...(v.creators ? { creators: v.creators } : {}),
    }
  if (name === 'agent_list' && Array.isArray(v.runs)) return { items: v.runs.map(project), next_cursor: v.next_cursor ?? null, ...(v.creators ? { creators: v.creators } : {}) }
  if (name === 'agent_read' && Array.isArray(v.matches)) return { hits: v.matches.map(project) }
  if (name === 'agent_create' && Array.isArray(v.items))
    return { ...v, items: v.items.map(item => projectReceipt(name, { ...item, replayed: item.replayed === true })) }
  if (name === 'agent_create' && v.run) return delegationReceipt(project(v.run as Row), input)
  if (name === 'agent_read' && v.run) {
    const { run, ...detail } = v
    return { ...detail, agent: project(run as Row) }
  }
  if (name === 'agent_create' && v.first_dispatch) {
    const created = project(v)
    return { ...created, first_dispatch: projectReceipt('agent_send', { driver: created.driver, ...(v.first_dispatch as Row) }) }
  }
  if (name === 'agent_send' && typeof v.target_session_id === 'number') {
    const dispatch = v.dispatch === 'replayed' ? v.original_dispatch ?? 'unknown' : v.dispatch ?? 'unknown'
    return {
      ...project(v),
      delivery_id: v.delivery_id ?? v.run_id ?? null,
      run_id: dispatch === 'queued' || dispatch === 'reported' ? null : v.run_id ?? null,
      dispatch,
      tracking: v.tracking === true,
      message_id: v.message_id == null ? null : String(v.message_id),
      replayed: v.dispatch === 'replayed',
    }
  }
  if (name === 'agent_read' && v.view === 'interaction') return {
    target: 'session:' + String(v.session_id), status: v.status ?? v.execution_phase, view: v.view,
    has_pending_interaction: !!v.pending_interaction,
    interaction_status: v.pending_interaction ? 'pending' : 'none',
    ...(typeof v.delivery_status === 'string' && { delivery_status: v.delivery_status }),
    pending_interaction: v.pending_interaction ?? null,
  }
  if (name === 'agent_respond' && typeof v.session_id === 'number') return {
    target: 'session:' + String(v.session_id), request_id: v.interaction_id, status: v.status,
    ...(typeof v.delivery_status === 'string' && { delivery_status: v.delivery_status }),
    ...(v.resumed === true && { resumed: true }),
    ...(v.stepwise === true && { stepwise: true }), ...(!!v.pending_interaction && !v.replayed && { pending_interaction: v.pending_interaction }),
    ...(v.replayed === true && { replayed: true }),
  }
  if (name === 'agent_set') {
    if (!v.model || !v.capabilities || typeof v.capabilities !== 'object') {
      const { version, ...settings } = v
      return project(settings)
    }
    return project({
      ...publicFields(v, ['session_id', 'driver', 'title', 'source', 'chat_type', 'execution_phase',
        'status', 'queued_count', 'workspace_id', 'workspace_name', 'model', 'available_models', 'supports_remote_interaction']),
      capabilities: publicFields(v.capabilities as Row,
        ['change_workspace', 'change_model', 'change_reasoning', 'rename', 'restriction_reason', 'can_respond', 'interaction_kinds', 'question_initiation']),
    })
  }
  if (name === 'agent_wait' && Array.isArray(v.finals)) return { ...v, finals: v.finals.map(agentFields) }
  if (name === 'agent_wait' && v.childId) return project(v)
  if (name === 'agent_read' && Array.isArray(v.rounds)) {
    const snapshot = (v.snapshot ?? v) as Row
    return {
      target: v.childId ? 'child:' + String(v.childId) : 'session:' + String(v.session_id),
      type: v.childId ? 'subagent' : 'session',
      title: v.title,
      status: snapshot.status ?? v.execution_phase,
      // 读取本身成功。只返回稳定的运行失败摘要，不转发驱动异常或触发工具失败判定。
      ...((snapshot.status ?? v.execution_phase) === 'failed' && {
        failure: publicRunFailure(snapshot.failure) ?? { code: 'run_failed', message: '目标运行失败，请在目标会话中核对详情' },
      }),
      ...(typeof snapshot.run_id === 'string' && { run_id: snapshot.run_id }),
      ...(typeof snapshot.delivery_id === 'string' && { delivery_id: snapshot.delivery_id }),
      // 目标已不可见或该次执行已失效时明确标记，避免把空结果当成真实历史。
      ...(typeof snapshot.stale === 'boolean' && { stale: snapshot.stale }),
      ...(v.pending_interaction ? { pending_interaction: v.pending_interaction } : {}),
      rounds: v.rounds,
      has_more: Boolean(v.has_more ?? v.next_cursor),
      next_cursor: v.next_cursor ?? null,
    }
  }
  if (name === 'agent_read' && Array.isArray(v.items)) {
    const snapshot = (v.snapshot ?? v) as Row
    return {
      target: v.childId ? 'child:' + String(v.childId) : 'session:' + String(v.session_id),
      type: v.childId ? 'subagent' : 'session',
      title: v.title,
      status: snapshot.status ?? v.execution_phase,
      // 读取本身成功。只返回稳定的运行失败摘要，不转发驱动异常或触发工具失败判定。
      ...((snapshot.status ?? v.execution_phase) === 'failed' && {
        failure: publicRunFailure(snapshot.failure) ?? { code: 'run_failed', message: '目标运行失败，请在目标会话中核对详情' },
      }),
      ...(typeof snapshot.run_id === 'string' && { run_id: snapshot.run_id }),
      ...(typeof snapshot.delivery_id === 'string' && { delivery_id: snapshot.delivery_id }),
      ...(v.pending_interaction ? { pending_interaction: v.pending_interaction } : {}),
      items: v.items,
      next_cursor: v.next_cursor ?? null,
    }
  }
  if (name === 'agent_read' && (Array.isArray(v.messages) || v.snapshot)) {
    const { messages, has_more, snapshot, tools, ...row } = v
    if (snapshot && typeof snapshot === 'object' && 'status' in snapshot) {
      const safe = publicFields(snapshot as Row, ['status','run_id','delivery_id','stale','phase','observed_at'])
      const failure = safe.status === 'failed' && !safe.stale && publicRunFailure((snapshot as Row).failure)
      return { target: 'session:' + String(v.session_id), type: 'session', snapshot: { ...safe, ...(failure && {failure}) } }
    }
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
    case 'agent_set':
    case 'session_control':
      action = args?.action === 'create' ? 'createSession'
        : args?.action === 'cancel' ? 'cancelSession' : 'getSessionSettings'
      break
    default:
      return routes.find(route => actions[route.action].handler === handler)?.name ?? handler
  }
  return routes.find(route => route.action === action)?.name ?? handler
}


export interface CreationPlan {
  summary: string
  version: string
  commit(): Promise<Row>
}

/** 调用方在所有计划完成后统一授权，逐项返回收据，未知结果禁止盲重试。 */
export function creationBatch(plans: CreationPlan[]) {
  if (!plans.length || plans.length > 8) throw new RangeError('一次可创建 1–8 个会话')
  const lines = plans.map((plan, i) => (i + 1) + '. ' + plan.summary.replace(/[\r\n]+/g, ' '))
  const limit = Math.floor(940 / plans.length)
  const summary = ['创建 ' + plans.length + ' 个会话',
    ...lines.map(line => line.length <= limit ? line : line.slice(0, limit - 55) + '…' + line.slice(-54))].join('\n')
  return {
    summary,
    approve: (write: Parameters<typeof approveBatchWrite>[0]) =>
      approveBatchWrite(write, summary, plans.map(() => 'session')),
    async commit(check: () => void, save?: (result: Row) => Promise<void>) {
      const items: Row[] = []
      const receipt = () => {
        const created_count = items.filter(item => item.created).length
        return { items, created_count, changed: items.some(item => item.changed || (item.created && !item.replayed)),
          status: items.length < plans.length ? 'pending' : created_count === 0 ? 'failed'
            : items.every(item => item.created && !item.dispatch_error) ? 'completed' : 'partial' }
      }
      for (const plan of plans) {
        check()
        let value: Row
        try { value = await plan.commit() }
        catch { value = { code: 'outcome_unknown', error: '创建结果待核对，请勿重复提交' } }
        // 未取得创建结论时不能推断为未创建，尤其不能据此重新派发。
        if (value.created !== true && value.created !== false) {
          value = { ...value, created: null, code: value.code ?? 'outcome_unknown' }
        }
        items.push({ ...value, replayed: value.replayed === true, index: items.length })
        await save?.(receipt())
      }
      return receipt()
    },
  }
}
