import {
  AddProjectTodoInputSchema,
  ArchiveProjectInputSchema,
  CreateProjectInputSchema,
  DeleteProjectInputSchema,
  GetProjectInputSchema,
  ListProjectsInputSchema,
  PROJECT_ADD_TODO_METHOD,
  PROJECT_ARCHIVE_METHOD,
  PROJECT_CREATE_METHOD,
  PROJECT_DELETE_METHOD,
  PROJECT_GET_METHOD,
  PROJECT_LIST_METHOD,
  PROJECT_UPDATE_METHOD,
  UpdateProjectInputSchema,
  type BusinessCallResult,
  type BusinessExecutionContext,
  type ProjectBusinessPort,
} from '@gugu/business-contracts'

export interface AgentSliceTool<TInput = unknown, TOutput = unknown> {
  readonly name: string
  readonly method: string
  readonly description: string
  readonly effect: 'read' | 'write'
  readonly destructive?: boolean
  execute(
    context: BusinessExecutionContext,
    rawInput: unknown,
    options: { operationId: string; confirmationReceiptId?: string; signal?: AbortSignal },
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

  const tools: AgentSliceTool[] = [listProjectsTool, addProjectTodoTool]

  if (port.getProject) {
    const getProject = port.getProject.bind(port)
    tools.push({
      name: 'get_project',
      method: PROJECT_GET_METHOD,
      description: '读取指定项目的详情与阶段待办列表。',
      effect: 'read',
      parseInput: rawInput => GetProjectInputSchema.parse(rawInput),
      async execute(context, rawInput, options) {
        const parsed = GetProjectInputSchema.safeParse(rawInput)
        if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '查询项目详情参数无效', retryable: false } }
        return getProject(context, parsed.data, { signal: options.signal })
      },
    })
  }

  if (port.createProject) {
    const createProject = port.createProject.bind(port)
    tools.push({
      name: 'create_project',
      method: PROJECT_CREATE_METHOD,
      description: '创建新项目，要求稳定 operationId 实现幂等去重。',
      effect: 'write',
      parseInput: rawInput => CreateProjectInputSchema.parse(rawInput),
      async execute(context, rawInput, options) {
        const parsed = CreateProjectInputSchema.safeParse(rawInput)
        if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '创建项目参数无效', retryable: false } }
        if (!options.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
        return createProject(context, parsed.data, { operationId: options.operationId, signal: options.signal })
      },
    })
  }

  if (port.updateProject) {
    const updateProject = port.updateProject.bind(port)
    tools.push({
      name: 'update_project',
      method: PROJECT_UPDATE_METHOD,
      description: '更新项目基础字段，支持 expectedVersion 乐观并发控制。',
      effect: 'write',
      parseInput: rawInput => UpdateProjectInputSchema.parse(rawInput),
      async execute(context, rawInput, options) {
        const parsed = UpdateProjectInputSchema.safeParse(rawInput)
        if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '更新项目参数无效', retryable: false } }
        if (!options.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
        return updateProject(context, parsed.data, { operationId: options.operationId, signal: options.signal })
      },
    })
  }

  if (port.archiveProject) {
    const archiveProject = port.archiveProject.bind(port)
    tools.push({
      name: 'archive_project',
      method: PROJECT_ARCHIVE_METHOD,
      description: '归档或取消归档指定项目。',
      effect: 'write',
      parseInput: rawInput => ArchiveProjectInputSchema.parse(rawInput),
      async execute(context, rawInput, options) {
        const parsed = ArchiveProjectInputSchema.safeParse(rawInput)
        if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '归档项目参数无效', retryable: false } }
        if (!options.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
        return archiveProject(context, parsed.data, { operationId: options.operationId, signal: options.signal })
      },
    })
  }

  if (port.deleteProject) {
    const deleteProject = port.deleteProject.bind(port)
    tools.push({
      name: 'delete_project',
      method: PROJECT_DELETE_METHOD,
      description: '软删指定项目至回收站；必须提供已批准的 confirmationReceiptId。',
      effect: 'write',
      destructive: true,
      parseInput: rawInput => DeleteProjectInputSchema.parse(rawInput),
      async execute(context, rawInput, options) {
        const parsed = DeleteProjectInputSchema.safeParse(rawInput)
        if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '删除项目参数无效', retryable: false } }
        if (!options.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
        if (!options.confirmationReceiptId?.trim()) {
          return { ok: false, error: { code: 'forbidden', message: '删除项目必须通过用户确认门', retryable: false } }
        }
        return deleteProject(context, parsed.data, {
          operationId: options.operationId,
          confirmationReceiptId: options.confirmationReceiptId,
          signal: options.signal,
        })
      },
    })
  }

  return tools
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
