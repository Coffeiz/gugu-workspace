import {
  AddProjectTodoInputSchema,
  ListProjectsInputSchema,
  PROJECT_ADD_TODO_METHOD,
  PROJECT_LIST_METHOD,
  type BusinessCallResult,
  type BusinessExecutionContext,
  type ProjectBusinessPort,
} from '@gugu/business-contracts'

export interface AgentSliceTool<TInput = unknown, TOutput = unknown> {
  readonly name: string
  readonly method: string
  readonly description: string
  readonly effect: 'read' | 'write'
  execute(
    context: BusinessExecutionContext,
    rawInput: unknown,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<TOutput>>
  parseInput(rawInput: unknown): TInput
}

/** 项目读取与新增待办垂直切片工具：仅依赖 @gugu/business-contracts，不直接访问数据库或 Core 内部。 */
export function createProjectSliceTools(port: ProjectBusinessPort): readonly AgentSliceTool[] {
  const listProjectsTool: AgentSliceTool = {
    name: 'list_projects',
    method: PROJECT_LIST_METHOD,
    description: '列出当前 owner 的项目，支持按状态和归档过滤。',
    effect: 'read',
    parseInput(rawInput) {
      return ListProjectsInputSchema.parse(rawInput ?? {})
    },
    async execute(context, rawInput, options) {
      const parsed = ListProjectsInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询项目参数无效', retryable: false } }
      }
      return port.listProjects(context, parsed.data, { signal: options.signal })
    },
  }

  const addProjectTodoTool: AgentSliceTool = {
    name: 'add_project_todo',
    method: PROJECT_ADD_TODO_METHOD,
    description: '在指定项目阶段下新增一条待办；要求稳定 operationId 实现幂等去重。',
    effect: 'write',
    parseInput(rawInput) {
      return AddProjectTodoInputSchema.parse(rawInput)
    },
    async execute(context, rawInput, options) {
      const parsed = AddProjectTodoInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '新增项目待办参数无效', retryable: false } }
      }
      if (!options.operationId.trim()) {
        return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      }
      return port.addProjectTodo(context, parsed.data, { operationId: options.operationId, signal: options.signal })
    },
  }

  return [listProjectsTool, addProjectTodoTool]
}

export class AgentToolRegistry {
  private readonly tools = new Map<string, AgentSliceTool>()

  register(tool: AgentSliceTool): this {
    if (this.tools.has(tool.name)) throw new Error(`工具重复注册: ${tool.name}`)
    this.tools.set(tool.name, tool)
    return this
  }

  registerMany(tools: readonly AgentSliceTool[]): this {
    for (const tool of tools) this.register(tool)
    return this
  }

  get(name: string): AgentSliceTool | undefined {
    return this.tools.get(name)
  }

  list(): readonly Pick<AgentSliceTool, 'name' | 'method' | 'description' | 'effect'>[] {
    return [...this.tools.values()].map(({ name, method, description, effect }) => ({
      name,
      method,
      description,
      effect,
    }))
  }
}

export { createClientSliceTools } from './clients.js'
export { createCalendarSliceTools } from './calendar.js'
export { createNoteSliceTools } from './notes.js'
export { createCanvasSliceTools } from './canvas.js'
export { createScheduledTaskSliceTools } from './scheduled-tasks.js'
