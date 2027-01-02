import { stageCompletion } from './stages.js'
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
  PROJECT_UPDATE_METHOD,
  UpdateProjectInputSchema,
  type AddProjectTodoInput,
  type AddProjectTodoOutput,
  type ArchiveProjectInput,
  type ArchiveProjectOutput,
  type BusinessCallResult,
  type BusinessExecutionContext,
  type CreateProjectInput,
  type CreateProjectOutput,
  type DeleteProjectInput,
  type DeleteProjectOutput,
  type GetProjectInput,
  type ListProjectsInput,
  type ListProjectsOutput,
  type ProjectBusinessPort,
  type ProjectDetail,
  type UpdateProjectInput,
  type UpdateProjectOutput,
} from '@gugu/business-contracts'
import { ProjectStatusSchema } from '@gugu/business-contracts'
import { CoreError, dataContext, type Stage } from '../contracts/index.js'
import { databaseTime, nowUtc } from '../data/codec.js'
import type { SqlDataRuntime } from '../data/runtime.js'
import { projectColorKey } from './colors.js'
import { nextProjectTodoNumber } from './domain.js'
import { SqlProjectRepository } from './repository.js'

export interface CoreProjectSliceOptions {
  /** 可选：校验执行代次；传入后，generation 小于当前有效代次的写入请求将被拒绝。 */
  currentGeneration?(ownerId: string, runId: string): Promise<number | null>
}

function mapCoreError(error: unknown): BusinessCallResult<never> {
  if (error instanceof CoreError) {
    const code =
      error.code === 'not_found'
        ? 'not_found'
        : error.code === 'conflict'
          ? 'conflict'
          : error.code === 'invalid_request'
            ? 'invalid_request'
            : error.code === 'schema_upgrade_required' || error.code === 'storage_error' || error.code === 'busy'
              ? 'storage_error'
              : 'internal_error'
    return {
      ok: false,
      error: {
        code,
        message: error.message,
        retryable: code === 'storage_error',
      },
    }
  }
  return {
    ok: false,
    error: {
      code: 'internal_error',
      message: '业务操作失败',
      retryable: false,
    },
  }
}

function parseStages(stagesJson: string): Stage[] {
  try {
    const parsed = JSON.parse(stagesJson) as unknown
    return Array.isArray(parsed) ? (parsed as Stage[]) : []
  } catch (error) {
    if (error instanceof SyntaxError) return []
    throw error
  }
}

/** Core 侧项目读写与新增待办垂直切片实现，直接复用 SqlDataRuntime 与 core_operation_receipts。 */
export function createCoreProjectSlicePort(
  core: SqlDataRuntime,
  options: CoreProjectSliceOptions = {},
): ProjectBusinessPort {
  return {
    async listProjects(
      context: BusinessExecutionContext,
      rawInput: ListProjectsInput,
      callOptions?: { signal?: AbortSignal },
    ): Promise<BusinessCallResult<ListProjectsOutput>> {
      const parsed = ListProjectsInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询项目参数无效', retryable: false } }
      }
      try {
        const projects = await core.transaction(
          dataContext(context.ownerId),
          data => data.projects.list(parsed.data.archived),
          { signal: callOptions?.signal },
        )
        const selected = projects
          .filter(project => !parsed.data.status || project.status === parsed.data.status)
          .sort((a, b) => (a.updated_at === b.updated_at ? 0 : a.updated_at < b.updated_at ? 1 : -1))
          .map(project => {
            const stages = parseStages(project.stages_json)
            const statusParsed = ProjectStatusSchema.safeParse(project.status)
            const status = statusParsed.success ? statusParsed.data : 'pending'
            return {
              id: project.id,
              name: project.name,
              status,
              color: projectColorKey(project.color) ?? '',
              deadline: project.deadline ?? null,
              startDate: project.start_date ?? null,
              version: project.version,
              stagesDone: stageCompletion(project, stages).filter(Boolean).length,
              stagesTotal: stages.length,
            }
          })
        return { ok: true, replayed: false, value: { projects: selected } }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async getProject(
      context: BusinessExecutionContext,
      rawInput: GetProjectInput,
      callOptions?: { signal?: AbortSignal },
    ): Promise<BusinessCallResult<ProjectDetail>> {
      const parsed = GetProjectInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询项目详情参数无效', retryable: false } }
      }
      try {
        const project = await core.transaction(
          dataContext(context.ownerId),
          data => data.projects.get(parsed.data.projectId),
          { signal: callOptions?.signal },
        )
        if (!project) return { ok: false, error: { code: 'not_found', message: '项目不存在或不属于当前账号', retryable: false } }
        const stages = parseStages(project.stages_json)
        const completed = stageCompletion(project, stages)
        const statusParsed = ProjectStatusSchema.safeParse(project.status)
        return {
          ok: true,
          replayed: false,
          value: {
            id: project.id,
            name: project.name,
            status: statusParsed.success ? statusParsed.data : 'pending',
            color: projectColorKey(project.color) ?? '',
            deadline: project.deadline ?? null,
            startDate: project.start_date ?? null,
            version: project.version,
            stagesDone: completed.filter(Boolean).length,
            stagesTotal: stages.length,
            archived: project.archived,
            stages: stages.map((stage, index) => ({
              name: typeof stage.name === 'string' && stage.name.trim() ? stage.name : '未命名阶段',
              done: completed[index]!,
              todos: (stage.todos ?? []).map(todo => ({
                ...(typeof todo.id === 'string' && todo.id.trim() ? { id: todo.id } : {}),
                text: typeof todo.text === 'string' && todo.text.trim() ? todo.text : '待办',
                done: Boolean(todo.done),
              })),
            })),
          },
        }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async createProject(
      context: BusinessExecutionContext,
      rawInput: CreateProjectInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<CreateProjectOutput>> {
      const parsed = CreateProjectInputSchema.safeParse(rawInput)
      if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '创建项目参数无效', retryable: false } }
      if (!callOptions.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return { ok: false, error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false } }
        }
      }
      try {
        const outcome = await core.operationWithTransaction<CreateProjectOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          PROJECT_CREATE_METHOD,
          parsed.data,
          async (tx, owner) => {
            const repository = new SqlProjectRepository(tx, owner, core.backend, nowUtc)
            const created = await repository.create({
              name: parsed.data.name,
              status: parsed.data.status,
              color: parsed.data.color,
              deadline: parsed.data.deadline ?? null,
              start_date: parsed.data.startDate ?? null,
            })
            return { projectId: created.id, name: created.name, version: created.version }
          },
          { signal: callOptions.signal },
        )
        return { ok: true, replayed: outcome.replayed, value: outcome.result, receiptId: callOptions.operationId }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async updateProject(
      context: BusinessExecutionContext,
      rawInput: UpdateProjectInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<UpdateProjectOutput>> {
      const parsed = UpdateProjectInputSchema.safeParse(rawInput)
      if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '更新项目参数无效', retryable: false } }
      if (!callOptions.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return { ok: false, error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false } }
        }
      }
      try {
        const outcome = await core.operationWithTransaction<UpdateProjectOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          PROJECT_UPDATE_METHOD,
          parsed.data,
          async (tx, owner) => {
            const repository = new SqlProjectRepository(tx, owner, core.backend, nowUtc)
            const project = await repository.get(parsed.data.projectId)
            if (!project) throw new CoreError('not_found', '项目不存在或不属于当前账号')
            if (parsed.data.expectedVersion !== undefined && project.version !== parsed.data.expectedVersion) {
              throw new CoreError('conflict', '项目版本已变更')
            }
            const patch: Record<string, unknown> = {}
            if (parsed.data.name !== undefined) patch.name = parsed.data.name
            if (parsed.data.status !== undefined) patch.status = parsed.data.status
            if (parsed.data.color !== undefined) patch.color = parsed.data.color
            if (parsed.data.deadline !== undefined) patch.deadline = parsed.data.deadline
            if (parsed.data.startDate !== undefined) patch.start_date = parsed.data.startDate
            const updated = await repository.update(project.id, project.version, patch)
            if (!updated) throw new CoreError('conflict', '项目版本已变更')
            return { projectId: project.id, version: project.version + 1 }
          },
          { signal: callOptions.signal },
        )
        return { ok: true, replayed: outcome.replayed, value: outcome.result, receiptId: callOptions.operationId }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async archiveProject(
      context: BusinessExecutionContext,
      rawInput: ArchiveProjectInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<ArchiveProjectOutput>> {
      const parsed = ArchiveProjectInputSchema.safeParse(rawInput)
      if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '归档项目参数无效', retryable: false } }
      if (!callOptions.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return { ok: false, error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false } }
        }
      }
      try {
        const outcome = await core.operationWithTransaction<ArchiveProjectOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          PROJECT_ARCHIVE_METHOD,
          parsed.data,
          async (tx, owner) => {
            const repository = new SqlProjectRepository(tx, owner, core.backend, nowUtc)
            const project = await repository.get(parsed.data.projectId)
            if (!project) throw new CoreError('not_found', '项目不存在或不属于当前账号')
            if (parsed.data.expectedVersion !== undefined && project.version !== parsed.data.expectedVersion) {
              throw new CoreError('conflict', '项目版本已变更')
            }
            const updated = await repository.update(project.id, project.version, { archived: parsed.data.archived })
            if (!updated) throw new CoreError('conflict', '项目版本已变更')
            return { projectId: project.id, archived: parsed.data.archived, version: project.version + 1 }
          },
          { signal: callOptions.signal },
        )
        return { ok: true, replayed: outcome.replayed, value: outcome.result, receiptId: callOptions.operationId }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async deleteProject(
      context: BusinessExecutionContext,
      rawInput: DeleteProjectInput,
      callOptions: { operationId: string; confirmationReceiptId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<DeleteProjectOutput>> {
      const parsed = DeleteProjectInputSchema.safeParse(rawInput)
      if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '删除项目参数无效', retryable: false } }
      if (!callOptions.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      if (!callOptions.confirmationReceiptId.trim()) {
        return { ok: false, error: { code: 'forbidden', message: '删除项目必须通过用户确认门', retryable: false } }
      }
      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return { ok: false, error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false } }
        }
      }
      try {
        const outcome = await core.operationWithTransaction<DeleteProjectOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          PROJECT_DELETE_METHOD,
          { ...parsed.data, confirmationReceiptId: callOptions.confirmationReceiptId },
          async (tx, owner) => {
            const repository = new SqlProjectRepository(tx, owner, core.backend, nowUtc)
            const project = await repository.get(parsed.data.projectId)
            if (!project) throw new CoreError('not_found', '项目不存在或不属于当前账号')
            if (parsed.data.expectedVersion !== undefined && project.version !== parsed.data.expectedVersion) {
              throw new CoreError('conflict', '项目版本已变更')
            }
            const deleted = await tx
              .updateTable('projects')
              .set({ deleted_at: databaseTime(nowUtc(), core.backend), version: project.version + 1 })
              .where('id', '=', project.id)
              .where('user_id', '=', owner)
              .where('version', '=', project.version)
              .where('deleted_at', 'is', null)
              .executeTakeFirst()
            if (Number(deleted.numUpdatedRows) !== 1) throw new CoreError('conflict', '项目版本已变更')
            return { projectId: project.id, canRestore: true }
          },
          { signal: callOptions.signal },
        )
        return { ok: true, replayed: outcome.replayed, value: outcome.result, receiptId: callOptions.operationId }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async addProjectTodo(
      context: BusinessExecutionContext,
      rawInput: AddProjectTodoInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<AddProjectTodoOutput>> {
      const parsed = AddProjectTodoInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '新增项目待办参数无效', retryable: false } }
      }
      if (!callOptions.operationId.trim()) {
        return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      }

      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return {
            ok: false,
            error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false },
          }
        }
      }

      try {
        const outcome = await core.operationWithTransaction<AddProjectTodoOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          PROJECT_ADD_TODO_METHOD,
          {
            projectId: parsed.data.projectId,
            stageIndex: parsed.data.stageIndex,
            text: parsed.data.text,
            ...(parsed.data.expectedVersion !== undefined ? { expectedVersion: parsed.data.expectedVersion } : {}),
          },
          async (tx, owner) => {
            const repository = new SqlProjectRepository(tx, owner, core.backend, nowUtc)
            const project = await repository.get(parsed.data.projectId)
            if (!project) throw new CoreError('not_found', '项目不存在或不属于当前账号')
            if (parsed.data.expectedVersion !== undefined && project.version !== parsed.data.expectedVersion) {
              throw new CoreError('conflict', '项目版本已变更')
            }
            const stages = parseStages(project.stages_json)
            const targetStage = stages[parsed.data.stageIndex]
            if (!targetStage) throw new CoreError('invalid_request', '目标阶段不存在')
            const todoId = `t${nextProjectTodoNumber(stages)}`
            targetStage.todos = [...(targetStage.todos ?? []), { id: todoId, text: parsed.data.text, done: false }]
            const updated = await repository.update(project.id, project.version, { stages_json: JSON.stringify(stages) })
            if (!updated) throw new CoreError('conflict', '项目版本已变更')
            return {
              projectId: project.id,
              stageIndex: parsed.data.stageIndex,
              todoId,
              text: parsed.data.text,
              projectVersion: project.version + 1,
            }
          },
          { signal: callOptions.signal },
        )
        return {
          ok: true,
          replayed: outcome.replayed,
          value: outcome.result,
          receiptId: callOptions.operationId,
        }
      } catch (error) {
        return mapCoreError(error)
      }
    },
  }
}
