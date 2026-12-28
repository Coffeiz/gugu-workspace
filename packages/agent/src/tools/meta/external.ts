import { z } from 'zod'
import { parseSessionOperation, sessionToolCatalog } from '../sessions/directory.js'

// 外部访问是显式授权的投影。新增内置工具、动态 MCP 或别名均不自动对外开放。
const sessionNames = new Set(['session_list', 'session_read', 'session_send', 'session_set'])

// 只投影允许外部使用的查询参数。发现与执行必须使用同一份严格校验器。
const common = {
  query: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(50).optional(),
}
const date = z.iso.date().optional()
const indexes = {
  list_projects: ['按名称或状态查询活动项目', z.strictObject({
    ...common, status: z.enum(['pending', 'active', 'done']).optional(),
  })],
  note_search: ['按标题搜索普通笔记', z.strictObject(common)],
  list_events: ['按标题、日期范围和类型查询日程', z.strictObject({
    ...common, from: date, to: date, type: z.enum(['event', 'deadline']).optional(),
  })],
  canvas_list: ['按标题查询画布', z.strictObject(common)],
  list_scheduled_tasks: ['按名称查询独立定时任务', z.strictObject(common)],
  list_workspaces: ['按名称查询文件工作区，不提供本机路径', z.strictObject(common)],
} as const

const id = z.number().int().positive().safe()
const details = {
  get_project: ['项目详情、摘要、阶段和待办', z.strictObject({ project_id: id })],
  note_get: ['普通笔记正文（带行号）', z.strictObject({ node_id: id })],
  canvas_get: ['画布节点标题、位置和连线', z.strictObject({
    canvas_id: id, offset: z.number().int().min(0).max(2147483647).optional(), limit: common.limit,
  })],
  get_scheduled_task: ['定时任务计划及最近运行状态（不含指令）', z.strictObject({ task_id: id })],
  view_media: ['当前会话工作区内的本地图片（相对路径，最大 4 MiB）', z.strictObject({
    path: z.string().min(1).max(2048).refine(path => !/[\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(path) &&
      path.split('/').every(part => !!part && part !== '.' && part !== '..')),
  })],
} as const
export type ExternalDetail = keyof typeof details
export function isExternalDetail(name: string): name is ExternalDetail {
  return Object.hasOwn(details, name)
}
export function parseExternalDetail<N extends ExternalDetail>(name: N, input: unknown) {
  return details[name][1].parse(input) as z.infer<(typeof details)[N][1]>
}
export function detailPrompt(name: ExternalDetail, args: Record<string, unknown>) {
  const target = args.project_id ?? args.node_id ?? args.canvas_id ?? args.task_id ?? args.path
  return details[name][0] + ' · ' + (name === 'view_media' ? String(target) : '#' + String(target))
}

export type ExternalIndex = keyof typeof indexes
export function isExternalIndex(name: string): name is ExternalIndex {
  return Object.hasOwn(indexes, name)
}

export function parseExternalIndex<N extends ExternalIndex>(name: N, input: unknown) {
  return indexes[name][1].parse(input) as z.infer<(typeof indexes)[N][1]>
}

export function parseExternalOperation(name: string, input: unknown) {
  if (isExternalDetail(name)) return parseExternalDetail(name, input)
  if (isExternalIndex(name)) return parseExternalIndex(name, input)
  if (!sessionNames.has(name)) throw new Error('未授权工具')
  return parseSessionOperation(name, input)
}

export function externalToolCatalog(platforms: string[]) {
  const sessions = sessionToolCatalog(platforms).flatMap((item) => {
    const f = item as { name: string; description: string; parameters: Record<string, unknown> }
    if (!sessionNames.has(f.name)) return []
    const inputSchema = f.parameters
    const description = f.name === 'session_send'
      ? '向本账号的另一个咕咕普通会话或已绑定的外部智能体会话发送消息。跨会话消息直接投递。主人从 IM 派发的本轮任务可向原 session_id 回信一次，原私聊直接发送，原群聊遵循本轮审批模式。仅发送适合该会话公开的结果，不能访问其他 IM 会话。'
      : f.description
    return [{ name: f.name, description, inputSchema }]
  })
  return [
    ...sessions,
    ...Object.entries({ ...indexes, ...details }).map(([name, [description, schema]]) => {
      const { $schema, ...inputSchema } = z.toJSONSchema(schema)
      return { name, description: description + (isExternalDetail(name) ? '，读取遵循发起会话本轮的权限模式' : '，最多返回 50 条，不包含正文'), inputSchema }
    }),
  ]
}

// 两个入口在各自完成可见性检查后合并目录。不要在过滤之前截取最近一页。
type Entry = {
  session_id: number
  platform?: string
  source: string | null
  execution_phase: string
  title: string
  updated_at: string
}
export function mergeSessionDirectory<T extends Entry>(rows: readonly T[], input: Record<string, unknown>) {
  const query = String(input.query ?? '').toLowerCase()
  return rows.filter(row =>
    (!input.platform || input.platform === 'all' || row.platform === input.platform) &&
    (!input.status || input.status === 'all' || row.execution_phase === input.status) &&
    (!input.source || (row.source ?? 'web') === input.source) &&
    row.title.toLowerCase().includes(query))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || b.session_id - a.session_id)
    .slice(0, Number(input.limit))
}
