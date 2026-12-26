import { z } from 'zod'
import { BUSINESS_PROTOCOL_VERSION, type BusinessExecutionContext } from './auth.js'
import type { BusinessContractError } from './errors.js'

export const PROJECT_LIST_METHOD = 'projects.list' as const
export const PROJECT_ADD_TODO_METHOD = 'projects.todos.add' as const

export const ProjectStatusSchema = z.enum(['pending', 'active', 'done'])
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>

export const ListProjectsInputSchema = z.strictObject({
  status: ProjectStatusSchema.optional(),
  archived: z.boolean().default(false),
})
export type ListProjectsInput = z.infer<typeof ListProjectsInputSchema>

export const ProjectSummarySchema = z.strictObject({
  id: z.number().int().positive().safe(),
  name: z.string().min(1).max(200),
  status: ProjectStatusSchema,
  color: z.string().max(300),
  deadline: z.string().nullable(),
  startDate: z.string().nullable(),
  version: z.number().int().nonnegative().safe(),
  stagesDone: z.number().int().nonnegative().safe(),
  stagesTotal: z.number().int().nonnegative().safe(),
})
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>

export const ListProjectsOutputSchema = z.strictObject({
  projects: z.array(ProjectSummarySchema),
})
export type ListProjectsOutput = z.infer<typeof ListProjectsOutputSchema>

export const AddProjectTodoInputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
  stageIndex: z.number().int().nonnegative().safe(),
  text: z.string().trim().min(1).max(500),
  expectedVersion: z.number().int().nonnegative().safe().optional(),
})
export type AddProjectTodoInput = z.infer<typeof AddProjectTodoInputSchema>

export const AddProjectTodoOutputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
  stageIndex: z.number().int().nonnegative().safe(),
  todoId: z.string().min(1).max(128),
  text: z.string().min(1).max(500),
  projectVersion: z.number().int().nonnegative().safe(),
})
export type AddProjectTodoOutput = z.infer<typeof AddProjectTodoOutputSchema>

export type BusinessCallResult<T> =
  | { ok: true; replayed: boolean; value: T; receiptId?: string }
  | { ok: false; error: BusinessContractError }

/** 业务切片端口：由 Core / 宿主实现，Agent 工具只依赖此契约。 */
export interface ProjectBusinessPort {
  listProjects(
    context: BusinessExecutionContext,
    input: ListProjectsInput,
    options?: { signal?: AbortSignal },
  ): Promise<BusinessCallResult<ListProjectsOutput>>
  addProjectTodo(
    context: BusinessExecutionContext,
    input: AddProjectTodoInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<AddProjectTodoOutput>>
}

export const PROJECT_SLICE_METHODS = {
  protocolVersion: BUSINESS_PROTOCOL_VERSION,
  list: PROJECT_LIST_METHOD,
  addTodo: PROJECT_ADD_TODO_METHOD,
} as const
