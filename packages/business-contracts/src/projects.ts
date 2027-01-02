import { z } from 'zod'
import { BUSINESS_PROTOCOL_VERSION, type BusinessExecutionContext } from './auth.js'
import type { BusinessContractError } from './errors.js'

export const PROJECT_LIST_METHOD = 'projects.list' as const
export const PROJECT_GET_METHOD = 'projects.get' as const
export const PROJECT_CREATE_METHOD = 'projects.create' as const
export const PROJECT_UPDATE_METHOD = 'projects.update' as const
export const PROJECT_ARCHIVE_METHOD = 'projects.archive' as const
export const PROJECT_DELETE_METHOD = 'projects.delete' as const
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

export const GetProjectInputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
})
export type GetProjectInput = z.infer<typeof GetProjectInputSchema>

export const ProjectDetailSchema = ProjectSummarySchema.extend({
  stages: z.array(z.strictObject({
    name: z.string().min(1).max(200),
    done: z.boolean(),
    todos: z.array(z.strictObject({
      id: z.string().min(1).max(128).optional(),
      text: z.string().min(1).max(500),
      done: z.boolean(),
    })).default([]),
  })),
  archived: z.boolean(),
})
export type ProjectDetail = z.infer<typeof ProjectDetailSchema>

export const CreateProjectInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  status: ProjectStatusSchema.default('pending'),
  color: z.string().max(300).default(''),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
})
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>

export const CreateProjectOutputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
  name: z.string().min(1).max(200),
  version: z.number().int().nonnegative().safe(),
})
export type CreateProjectOutput = z.infer<typeof CreateProjectOutputSchema>

export const UpdateProjectInputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
  expectedVersion: z.number().int().nonnegative().safe().optional(),
  name: z.string().trim().min(1).max(200).optional(),
  status: ProjectStatusSchema.optional(),
  color: z.string().max(300).optional(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
})
export type UpdateProjectInput = z.infer<typeof UpdateProjectInputSchema>

export const UpdateProjectOutputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
  version: z.number().int().nonnegative().safe(),
})
export type UpdateProjectOutput = z.infer<typeof UpdateProjectOutputSchema>

export const ArchiveProjectInputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
  archived: z.boolean().default(true),
  expectedVersion: z.number().int().nonnegative().safe().optional(),
})
export type ArchiveProjectInput = z.infer<typeof ArchiveProjectInputSchema>

export const ArchiveProjectOutputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
  archived: z.boolean(),
  version: z.number().int().nonnegative().safe(),
})
export type ArchiveProjectOutput = z.infer<typeof ArchiveProjectOutputSchema>

export const DeleteProjectInputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
  expectedVersion: z.number().int().nonnegative().safe().optional(),
})
export type DeleteProjectInput = z.infer<typeof DeleteProjectInputSchema>

export const DeleteProjectOutputSchema = z.strictObject({
  projectId: z.number().int().positive().safe(),
  canRestore: z.boolean(),
})
export type DeleteProjectOutput = z.infer<typeof DeleteProjectOutputSchema>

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
  getProject?(
    context: BusinessExecutionContext,
    input: GetProjectInput,
    options?: { signal?: AbortSignal },
  ): Promise<BusinessCallResult<ProjectDetail>>
  createProject?(
    context: BusinessExecutionContext,
    input: CreateProjectInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<CreateProjectOutput>>
  updateProject?(
    context: BusinessExecutionContext,
    input: UpdateProjectInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<UpdateProjectOutput>>
  archiveProject?(
    context: BusinessExecutionContext,
    input: ArchiveProjectInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<ArchiveProjectOutput>>
  deleteProject?(
    context: BusinessExecutionContext,
    input: DeleteProjectInput,
    options: { operationId: string; confirmationReceiptId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<DeleteProjectOutput>>
  addProjectTodo(
    context: BusinessExecutionContext,
    input: AddProjectTodoInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<AddProjectTodoOutput>>
}

export const PROJECT_SLICE_METHODS = {
  protocolVersion: BUSINESS_PROTOCOL_VERSION,
  list: PROJECT_LIST_METHOD,
  get: PROJECT_GET_METHOD,
  create: PROJECT_CREATE_METHOD,
  update: PROJECT_UPDATE_METHOD,
  archive: PROJECT_ARCHIVE_METHOD,
  delete: PROJECT_DELETE_METHOD,
  addTodo: PROJECT_ADD_TODO_METHOD,
} as const
