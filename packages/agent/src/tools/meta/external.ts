import { z } from 'zod'
import { parseSessionOperation, sessionToolCatalog } from '../sessions/directory.js'

// 外部访问是显式授权的投影。新增内置工具、动态 MCP 或别名均不自动对外开放。
const sessionNames = new Set(['session_list', 'session_read', 'session_send', 'session_set'])

const indexes = [
  ['list_projects', '按名称查询进行中的项目'],
  ['note_search', '按标题搜索笔记'],
  ['list_events', '按标题查询日历日程及日期时间'],
  ['canvas_list', '按标题查询画布'],
  ['list_scheduled_tasks', '按名称查询定时任务'],
  ['list_workspaces', '按名称查询文件工作区，不提供本机路径'],
] as const

export type ExternalIndex = typeof indexes[number][0]
export function isExternalIndex(name: string): name is ExternalIndex {
  return indexes.some(([key]) => key === name)
}

const query = z.strictObject({ query: z.string().trim().max(200).optional() })
export function parseExternalOperation(name: string, input: unknown) {
  if (isExternalIndex(name)) return query.parse(input)
  return parseSessionOperation(name, input)
}

export function externalToolCatalog(platforms: string[]) {
  const sessions = sessionToolCatalog(platforms).flatMap((item) => {
    const f = item as { name: string; description: string; parameters: Record<string, unknown> }
    if (!sessionNames.has(f.name)) return []
    const inputSchema = f.parameters
    const description = f.name === 'session_send'
      ? '向本账号的另一个咕咕普通会话或已绑定的外部智能体会话发送消息。发送遵循发起会话的审批模式，不支持 IM。'
      : f.description
    return [{ name: f.name, description, inputSchema }]
  })
  return [
    ...sessions,
    ...indexes.map(([name, description]) => ({
      name, description: description + '，最多返回 50 条，不包含正文',
      inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 200 } }, additionalProperties: false },
    })),
  ]
}
