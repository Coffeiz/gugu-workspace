import { approveBatchWrite, batchRequiresConfirmation, type BatchApprovalPolicy } from '@gugu/agent/tools/confirmation'
import { invalidInputResult } from '@gugu/agent/tools/input-errors'
import type { Json } from '@gugu/agent/models'
import {externalAgentInputError,resolveExternalAgentAction,projectAgentResult,publicPendingInteraction} from '@gugu/agent/tools/agents/directory'
export {projectAgentResult,publicPendingInteraction}
import { getModuleGuide, MODULE_GUIDES, EXTERNAL_GUIDE_MODULES, externalGuideResources, readExternalGuideResource } from './external-guides.js'
export { getModuleGuide, MODULE_GUIDES, EXTERNAL_GUIDE_MODULES, externalGuideResources, readExternalGuideResource }
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { externalToolCatalog, parseExternalOperation } from '@gugu/agent/tools/meta/external'
import { searchGrantedTools } from '@gugu/agent/tools/meta/index'
import type { DesktopProjectDetails, DesktopNote } from '../contracts/desktop.js'
import { stageSchemas } from '../projects/agent-tools.js'
import { normalizeProjectStages } from '../projects/domain.js'
import { PROJECT_COLOR_KEYS } from '../projects/colors.js'
import { prepareProjectStageChange, type ProjectStageOperation } from '../projects/stages.js'
import { externalCanvasBatch, externalCanvasNote } from '../mind/external-batch.js'

type Row = Record<string, unknown>
export interface ExternalBusinessHost {
  request<T = unknown>(method: string, params: Row, operationId?: string): Promise<T>
  projectLifecycle(id: number, action: 'delete' | 'restore', valid: () => void, version?: number): Promise<unknown>
  runTask(id: number, valid: () => void): Promise<unknown>
}
type Execution = ExternalBusinessHost & { valid(): void }
type Policy = 'index' | 'detail' | 'write' | 'destructive'
const modules = ['project', 'calendar', 'note', 'canvas', 'schedule', 'session', 'agent', 'workspace'] as const
type Module = typeof modules[number]
function tool<S extends z.ZodType>(module: Module, description: string, schema: S,
  execute: (args: z.output<S>, api: Execution) => Promise<unknown>, policy: Policy = 'write') {
  return { module, description, schema, policy, destructive: policy === 'destructive',
    parse: (args: unknown) => schema.parse(args) as Row,
    run: (args: Row, api: Execution) => execute(schema.parse(args), api) }
}

const id = z.number().int().positive().safe()
const title = z.string().trim().min(1).max(200)
const body = z.string().max(50000)
const date = z.iso.date()
const version = id.optional()
const project = { project_id: id, version }
const fields = {
  status: z.enum(['pending', 'active', 'done']).optional(), color: z.enum(PROJECT_COLOR_KEYS).optional(),
  priority: z.enum(['high', 'medium', 'low']).optional(), summary: z.string().max(200).optional(),
}
function receipt(key: string, row: { id: number; version?: number }) {
  return { success: true, [key]: row.id, ...(row.version === undefined ? {} : { version: row.version }) }
}
async function updateProject(api: Execution, projectId: number, expected: number | undefined, changes: Row) {
  const revision = expected ?? (await api.request<DesktopProjectDetails>('projects.board.get', { id: projectId })).version
  return receipt('project_id', await api.request('projects.board.update', { id: projectId, version: revision, fields: changes }))
}
function stage(action: keyof typeof stageSchemas, description: string, policy: Policy = 'write') {
  const { project: ignored, ...shape } = stageSchemas[action].shape
  const schema = z.strictObject({ ...shape, ...project })
  return tool('project', description, schema, async ({ project_id, version, ...args }, api) => {
    const row = await api.request<DesktopProjectDetails>('projects.board.get', { id: project_id })
    const result = prepareProjectStageChange({ id: row.id, stages_json: JSON.stringify(row.stages), current_stage: row.currentStage },
      { action, ...args } as ProjectStageOperation)
    if ('error' in result) return { error: result.error }
    const saved = await updateProject(api, project_id, version ?? row.version, result.fields)
    const results = result.value.results
    if (!Array.isArray(results)) return saved
    const failed = results.flatMap((item, index) => item.error ? [index] : [])
    return failed.length ? { ...saved, success: false, status: 'partial', failed_indexes: failed } : saved
  }, policy)
}
const projects = {
  create_project: tool('project', '创建项目，可指定阶段和待办', z.strictObject({
    project_name: title, start_date: date, deadline: date, ...fields,
    stages: z.array(z.union([title, z.strictObject({ label: title, todos: z.array(title).optional() })])).min(1).optional(),
  }), async ({ project_name, stages, ...rest }, api) => {
    const normalized = normalizeProjectStages(stages ?? ['计划', '执行', '交付'])
    return receipt('project_id', await api.request('projects.board.create', {
      fields: { ...rest, name: project_name, stages: normalized, current_stage: normalized[0]!.key },
    }))
  }),
  update_project: tool('project', '修改项目名称、周期、摘要、状态、优先级或颜色', z.strictObject({
    ...project, ...fields, name: title.optional(), start_date: date.optional(), deadline: date.optional(),
  }), ({ project_id, version, ...changes }, api) => updateProject(api, project_id, version, changes)),
  archive_project: tool('project', '归档项目，传 archived=false 取消归档', z.strictObject({ ...project, archived: z.boolean() }),
    ({ project_id, version, archived }, api) => updateProject(api, project_id, version, { archived })),
  list_inactive_projects: tool('project', '查看归档或回收站项目索引', z.strictObject({
    collection: z.enum(['archived', 'deleted']), offset: z.number().int().nonnegative().optional(),
  }), async ({ collection, offset = 0 }, api) => {
    const { items } = await api.request<{ items: DesktopProjectDetails[] }>('projects.board.list', { collection, offset })
    return items.map(({ id, name, version }) => ({ project_id: id, name, version }))
  }, 'index'),
  delete_project: tool('project', '项目移至回收站，关联活动和项目目录一起处理', z.strictObject(project),
    async ({ project_id, version }, api) => {
      await api.projectLifecycle(project_id, 'delete', api.valid, version)
      return { success: true, project_id }
    }, 'destructive'),
  restore_project: tool('project', '从回收站恢复项目', z.strictObject({ project_id: id }), async ({ project_id }, api) => {
    await api.projectLifecycle(project_id, 'restore', api.valid)
    return { success: true, project_id }
  }),
  add_stage: stage('add_stage', '新增项目阶段'),
  remove_stage: stage('remove_stage', '删除阶段和所属待办', 'destructive'),
  rename_stage: stage('rename_stage', '按阶段键或名称重命名'),
  set_stages: stage('set_stages', '整体替换项目阶段及待办', 'destructive'),
  update_stage: stage('update_stage', '切换阶段，添加、改名、移动、勾选或删除待办'),
}

const eventFields = { time: z.string().optional(), endTime: z.string().optional(), description: body.optional() }
const calendar = {
  get_event: tool('calendar', '查看日历活动详情', z.strictObject({ event_id: id }), async ({ event_id }, api) => {
    const event = (await api.request<Row[]>('calendar.list', {})).find(e => e.id === event_id)
    if (!event) return { error: '活动不存在或不可访问' }
    const { title, date, time, endTime, description, version } = event
    return { event_id, title, date, time, endTime, description, version }
  }, 'detail'),
  create_event: tool('calendar', '创建日历活动', z.strictObject({ title, date, ...eventFields }),
    async (args, api) => receipt('event_id', await api.request('calendar.create', args))),
  update_event: tool('calendar', '修改日历活动，版本见 get_event', z.strictObject({
    event_id: id, version: id, title: title.optional(), date: date.optional(), ...eventFields,
  }), async ({ event_id, ...body }, api) => receipt('event_id', await api.request('calendar.update', { id: event_id, body }))),
  delete_event: tool('calendar', '删除日历活动', z.strictObject({ event_id: id, version: id }), async ({ event_id, version }, api) => {
    await api.request('calendar.delete', { id: event_id, version })
    return { success: true, event_id }
  }, 'destructive'),
}
const editNote = z.strictObject({ node_id: id, version: id, title: title.optional(), content: body.optional() })
const notes = {
  note_create: tool('note', '创建普通笔记', z.strictObject({ title: title.optional(), content: body }),
    async ({ title, content }, api) => receipt('node_id', await api.request('mind.notes.create', { title, contentMd: content }))),
  note_update: tool('note', '修改普通笔记标题或替换 Markdown 正文，版本见 note_get', editNote,
    async ({ node_id, version, title, content }, api) => receipt('node_id', await api.request('mind.notes.update',
      { id: node_id, fields: { version, title, contentMd: content } }))),
  note_append: tool('note', '在普通笔记末尾原样追加 Markdown', z.strictObject({ node_id: id, content: body.min(1), version }),
    async ({ node_id, content, version }, api) => {
      const current = await api.request<DesktopNote | null>('mind.notes.get', { id: node_id })
      if (!current) return { error: '笔记不存在或不可访问' }
      return receipt('node_id', await api.request('mind.notes.update',
        { id: node_id, fields: { version: version ?? current.version, contentMd: current.contentMd + content } }))
    }),
  note_delete: tool('note', '删除普通笔记', z.strictObject({ node_id: id }), async ({ node_id }, api) => {
    await api.request('mind.notes.delete', { id: node_id })
    return { success: true, node_id }
  }, 'destructive'),
}

function batchId(canvas: number, request: string) {
  const hex = createHash('sha256').update(JSON.stringify(['external.canvas.batch', canvas, request])).digest('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), '5' + hex.slice(13, 16), '8' + hex.slice(17, 20), hex.slice(20, 32)].join('-')
}
const canvas = {
  canvas_create: tool('canvas', '新建画布', z.strictObject({ title }), async (args, api) =>
    receipt('canvas_id', await api.request('mind.canvases.create', args))),
  canvas_update: tool('canvas', '重命名画布', z.strictObject({ canvas_id: id, title }), async ({ canvas_id, title }, api) => {
    await api.request('mind.canvases.update', { id: canvas_id, body: { title } })
    return { success: true, canvas_id }
  }),
  canvas_delete: tool('canvas', '删除画布', z.strictObject({ canvas_id: id }), async ({ canvas_id }, api) => {
    await api.request('mind.canvases.delete', { id: canvas_id })
    return { success: true, canvas_id }
  }, 'destructive'),
  canvas_get_note: tool('canvas', '读取画布便签正文和版本', externalCanvasNote,
    (args, api) => api.request('external.read', { name: 'canvas_get_note', args }), 'detail'),
  canvas_update_note: tool('canvas', '修改画布便签，版本见 canvas_get_note', editNote,
    async ({ node_id, version, title, content }, api) => {
      await api.request('mind.canvases.notes.update', { id: node_id, fields: { version, title, contentMd: content } })
      return { success: true, node_id }
    }),
  canvas_disconnect: tool('canvas', '移除画布连线', z.strictObject({ canvas_id: id, relation_id: id }),
    async ({ canvas_id, relation_id }, api) => {
      await api.request('mind.canvases.relations.delete', { canvasId: canvas_id, id: relation_id })
      return { success: true, relation_id }
    }, 'destructive'),
  canvas_batch: tool('canvas', '原子编辑画布：新增便签、放置项目或活动、调整布局、连线、移除节点或删除便签。单项也用此工具，同次重试复用 request_id',
    externalCanvasBatch, (args, api) => api.request('mind.canvases.batch', args, batchId(args.canvas_id, args.request_id))),
}

const taskFields = {
  name: title, instruction: body.min(1), execution_mode: z.enum(['instruction', 'reminder']),
  schedule_kind: z.enum(['once', 'cron', 'interval']), start_at: title.optional(), end_at: title.nullable().optional(),
  cron: title.optional(), interval_minutes: id.optional(), enabled: z.boolean().optional(),
}
const schedule = {
  create_scheduled_task: tool('schedule', '创建独立桌面定时任务，时间使用 ISO 格式，提醒用 reminder，模型执行用 instruction',
    z.strictObject(taskFields), async ({ instruction, ...fields }, api) =>
      receipt('task_id', await api.request('schedules.create', { fields: { ...fields, payload: instruction, channels: ['web'] } }))),
  update_scheduled_task: tool('schedule', '修改独立任务或用 enabled 启停任务',
    z.strictObject(taskFields).partial().extend({ task_id: id }), async ({ task_id, instruction, ...fields }, api) => {
      await api.request('schedules.update', { id: task_id, external: true, fields: { ...fields, ...(instruction === undefined ? {} : { payload: instruction }) } })
      return { success: true, task_id }
    }),
  delete_scheduled_task: tool('schedule', '删除独立任务', z.strictObject({ task_id: id }), async ({ task_id }, api) => {
    await api.request('schedules.delete', { id: task_id, external: true })
    return { success: true, task_id }
  }, 'destructive'),
  run_scheduled_task: tool('schedule', '立即执行独立桌面任务，可能调用模型', z.strictObject({ task_id: id }), async ({ task_id }, api) => {
    await api.runTask(task_id, api.valid)
    return { success: true, task_id }
  }),
}

const registry = { ...projects, ...calendar, ...notes, ...canvas, ...schedule }
const readModules: Record<string, Module> = {
  get_project: 'project', list_projects: 'project', list_events: 'calendar', note_get: 'note', note_search: 'note',
  canvas_get: 'canvas', canvas_list: 'canvas', get_scheduled_task: 'schedule', list_scheduled_tasks: 'schedule',
  view_media: 'workspace', list_workspaces: 'workspace',
  agent_list:'agent',agent_read:'agent',agent_send:'agent',agent_respond:'agent',agent_create:'agent',agent_set:'agent',agent_cancel:'agent',agent_wait:'agent',
}
export function isBusinessOperation(name: string): name is keyof typeof registry {
  return Object.hasOwn(registry, name)
}
export function externalBusinessCatalog(platforms: string[], externalWake = false) {
  return [...externalToolCatalog(platforms, externalWake), ...Object.entries(registry).map(([name, entry]) => {
    const { $schema, ...inputSchema } = z.toJSONSchema(entry.schema, { io: 'input' })
    return { name, description: entry.description + (entry.destructive ? '，需本人确认' : ''), inputSchema }
  })]
}
export function searchExternalTools(tools: Parameters<typeof searchGrantedTools>[0], input: Row) {
  try {
    if (!Object.hasOwn(input, 'module')) return searchGrantedTools(tools, input)
    const { module: rawModule, ...selection } = input
    const module = z.enum(modules).parse(rawModule)
    const scope = module === 'session' ? 'agent' : module
    // 模块只能缩小当前授权目录，按名和关键词检索仍走共享校验与排序。
    const scoped = tools.filter(({ name }) =>
      (isBusinessOperation(name) ? registry[name].module : readModules[name]) === scope)
    if (Object.hasOwn(selection, 'names') || Object.hasOwn(selection, 'query'))
      return searchGrantedTools(scoped, selection)
    const { view } = z.strictObject({ view: z.enum(['summary', 'guide']).optional() }).parse(selection)
    if (view === 'guide') return { module, view, guide: getModuleGuide(scope) ?? '' }
    return { results: scoped.map(({ name, description }) => ({ name, description })) }
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error
    return {
      error: 'tool_input_invalid',
      tool: 'gugu_search_tools',
      usage_hint: '传 module 查看摘要，另加 view="guide" 阅读指南。检索时可限定 module，任选 names（1 至 20 个工具名）或 query（可带 limit 1 至 20），不要同时传 view。',
    }
  }
}
export function parseExternalTool(name: string, args: Row) {
  return isBusinessOperation(name) ? registry[name].parse(args) : parseExternalOperation(name, args)
}

type Permissions = { detail(summary: string): Promise<boolean>; write?(summary: string, force: boolean): Promise<boolean> }
export async function executeBusinessTool(name: keyof typeof registry, input: Row, host: ExternalBusinessHost,
  valid: () => void, permissions?: Permissions) {
  valid()
  const entry = registry[name]
  const args = entry.parse(input)
  const operations = name === 'canvas_batch' ? externalCanvasBatch.parse(args).operations : []
  const policies: BatchApprovalPolicy[] = [entry.destructive ? 'always' : 'session']
  for (const op of operations)
    policies.push(op.kind === 'remove_item' || op.kind === 'delete_note' ? 'always' : 'session')
  if (name === 'update_stage' && Array.isArray(args.todos))
    for (const todo of args.todos) policies.push(todo.remove === true ? 'always' : 'session')
  const targets = name === 'canvas_batch'
    ? operations.map(op => op.kind + ('node_id' in op ? '#' + op.node_id : 'item_id' in op ? '#' + op.item_id : '')).join('、')
    : name === 'update_stage' && batchRequiresConfirmation(policies) ? '含删除待办' : ''
  const preview = JSON.stringify(args)
  const summary = [entry.description, targets, preview.length > 600 ? preview.slice(0, 600) + '…' : preview].filter(Boolean).join(' · ')
  const allowed = entry.policy === 'index' || (entry.policy === 'detail'
    ? await permissions?.detail(summary) : await approveBatchWrite(permissions?.write?.bind(permissions), summary, policies))
  if (!allowed) return { error: '未获本次操作授权' }
  valid()
  const result = await entry.run(args, {
    ...host, valid,
    request(method, params, operationId) {
      valid()
      return host.request(method, params, operationId)
    },
  }).catch((error: unknown) => {
    valid()
    if (error instanceof Error && 'code' in error) {
      if (error.code === 'unknown_result') return { status: 'unknown', error: '操作结果未知，请先重新读取核对，勿重复提交' }
      if (error.code === 'conflict') return { status: 'error', error: '对象状态冲突，请重新读取并核对后再操作' }
    }
    throw error
  })
  valid()
  return result
}

export function resolveCollaboration(name:string,input:Row, externalWake = false){
  return resolveExternalAgentAction(name,input,externalWake)
}

export function externalInputError(tool: { name: string; inputSchema: Row }, input: Row, wake: boolean, error?: unknown) {
  if (tool.name.startsWith('agent_')) {
    const details = externalAgentInputError(tool.name, input, wake)
    if (details) return details
  }
  const definition = { name: tool.name, schema: { function: { name: tool.name, parameters: tool.inputSchema as Json } } }
  return invalidInputResult(definition, input, error).value
}
