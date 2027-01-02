import { sql } from 'kysely'
import {
  CreateScheduledTaskInputSchema,
  ListScheduledTasksInputSchema,
  SCHEDULED_TASK_CREATE_METHOD,
  type BusinessCallResult,
  type BusinessExecutionContext,
  type CreateScheduledTaskInput,
  type CreateScheduledTaskOutput,
  type ListScheduledTasksInput,
  type ListScheduledTasksOutput,
  type ScheduledTaskBusinessPort,
} from '@gugu/business-contracts'
import { CoreError, dataContext } from '../contracts/index.js'
import { databaseTime, nowUtc } from '../data/codec.js'
import type { SqlDataRuntime } from '../data/runtime.js'

export interface CoreScheduledTaskSliceOptions {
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
    return { ok: false, error: { code, message: error.message, retryable: code === 'storage_error' } }
  }
  return { ok: false, error: { code: 'internal_error', message: '定时任务操作失败', retryable: false } }
}

/** Core 侧定时任务读写垂直切片实现（scheduled_tasks + core_operation_receipts）。 */
export function createCoreScheduledTaskSlicePort(
  core: SqlDataRuntime,
  options: CoreScheduledTaskSliceOptions = {},
): ScheduledTaskBusinessPort {
  return {
    async listTasks(
      context: BusinessExecutionContext,
      rawInput: ListScheduledTasksInput,
      callOptions?: { signal?: AbortSignal },
    ): Promise<BusinessCallResult<ListScheduledTasksOutput>> {
      const parsed = ListScheduledTasksInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询定时任务参数无效', retryable: false } }
      }
      try {
        const normalized = dataContext(context.ownerId).ownerId
        const owner = core.backend === 'sqlite' ? normalized.replaceAll('-', '') : normalized
        callOptions?.signal?.throwIfAborted()
        const filter = parsed.data.enabledOnly
          ? core.backend === 'sqlite'
            ? sql` AND enabled = 1`
            : sql` AND enabled = true`
          : sql``
        const result = await sql<{
          id: number
          name: string
          cron: string
          schedule_kind: string
          channels: string
          enabled: boolean | number
          execution_mode: 'reminder' | 'instruction'
        }>`SELECT id, name, cron, schedule_kind, channels, enabled, execution_mode
           FROM scheduled_tasks
           WHERE user_id = ${owner}${filter}
           ORDER BY id DESC`.execute(core.db)
        callOptions?.signal?.throwIfAborted()
        return {
          ok: true,
          replayed: false,
          value: {
            tasks: result.rows.map(row => ({
              id: Number(row.id),
              name: row.name,
              cron: row.cron,
              scheduleKind: row.schedule_kind === 'interval' || row.schedule_kind === 'once' ? row.schedule_kind : 'cron',
              channels: row.channels,
              enabled: Boolean(row.enabled),
              executionMode: row.execution_mode === 'instruction' ? 'instruction' : 'reminder',
            })),
          },
        }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async createTask(
      context: BusinessExecutionContext,
      rawInput: CreateScheduledTaskInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<CreateScheduledTaskOutput>> {
      const parsed = CreateScheduledTaskInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '创建定时任务参数无效', retryable: false } }
      }
      if (!callOptions.operationId.trim()) {
        return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      }
      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return { ok: false, error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false } }
        }
      }
      try {
        const outcome = await core.operationWithTransaction<CreateScheduledTaskOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          SCHEDULED_TASK_CREATE_METHOD,
          {
            name: parsed.data.name,
            payload: parsed.data.payload,
            cron: parsed.data.cron,
            channels: parsed.data.channels,
            executionMode: parsed.data.executionMode,
          },
          async (tx, owner) => {
            const now = databaseTime(nowUtc(), core.backend)
            const enabledValue = core.backend === 'sqlite' ? 1 : true
            const inserted = await sql<{ id: number; name: string; enabled: boolean | number }>`
              INSERT INTO scheduled_tasks (
                user_id, name, payload, cron, schedule_kind, channels, enabled,
                authorized_tools, email_attachment_file_paths, created_at, updated_at, execution_mode
              ) VALUES (
                ${owner}, ${parsed.data.name}, ${parsed.data.payload}, ${parsed.data.cron},
                'cron', ${parsed.data.channels}, ${enabledValue},
                '[]', '[]', ${now}, ${now}, ${parsed.data.executionMode}
              ) RETURNING id, name, enabled
            `.execute(tx)
            const row = inserted.rows[0]!
            return { taskId: Number(row.id), name: row.name, enabled: Boolean(row.enabled) }
          },
          { signal: callOptions.signal },
        )
        return { ok: true, replayed: outcome.replayed, value: outcome.result, receiptId: callOptions.operationId }
      } catch (error) {
        return mapCoreError(error)
      }
    },
  }
}
