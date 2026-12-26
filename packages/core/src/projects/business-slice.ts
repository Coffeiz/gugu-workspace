import {
  AddProjectTodoInputSchema,
  ListProjectsInputSchema,
  PROJECT_ADD_TODO_METHOD,
  type AddProjectTodoInput,
  type AddProjectTodoOutput,
  type BusinessCallResult,
  type BusinessExecutionContext,
  type ListProjectsInput,
  type ListProjectsOutput,
  type ProjectBusinessPort,
} from '@gugu/business-contracts'
import { ProjectStatusSchema } from '@gugu/business-contracts'
import { CoreError, dataContext, type Stage } from '../contracts/index.js'
import { nowUtc } from '../data/codec.js'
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
              stagesDone: stages.filter(stage => stage.done).length,
              stagesTotal: stages.length,
            }
          })
        return { ok: true, replayed: false, value: { projects: selected } }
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
