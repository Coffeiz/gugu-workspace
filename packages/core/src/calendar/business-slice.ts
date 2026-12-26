import { sql } from 'kysely'
import {
  CALENDAR_CREATE_EVENT_METHOD,
  CALENDAR_DELETE_EVENT_METHOD,
  CALENDAR_UPDATE_EVENT_METHOD,
  CreateCalendarEventInputSchema,
  DeleteCalendarEventInputSchema,
  ListCalendarEventsInputSchema,
  UpdateCalendarEventInputSchema,
  type BusinessCallResult,
  type BusinessExecutionContext,
  type CalendarBusinessPort,
  type CreateCalendarEventInput,
  type CreateCalendarEventOutput,
  type DeleteCalendarEventInput,
  type DeleteCalendarEventOutput,
  type ListCalendarEventsInput,
  type ListCalendarEventsOutput,
  type UpdateCalendarEventInput,
  type UpdateCalendarEventOutput,
} from '@gugu/business-contracts'
import { CoreError, dataContext } from '../contracts/index.js'
import { databaseTime, nowUtc } from '../data/codec.js'
import type { SqlDataRuntime } from '../data/runtime.js'

export interface CoreCalendarSliceOptions {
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
  return { ok: false, error: { code: 'internal_error', message: '日程操作失败', retryable: false } }
}

/** Core 侧日历读写垂直切片实现，直接复用 SqlDataRuntime 与 core_operation_receipts。 */
export function createCoreCalendarSlicePort(
  core: SqlDataRuntime,
  options: CoreCalendarSliceOptions = {},
): CalendarBusinessPort {
  const normalizeOwner = (raw: string) => {
    const normalized = dataContext(raw).ownerId
    return core.backend === 'sqlite' ? normalized.replaceAll('-', '') : normalized
  }

  return {
    async listEvents(
      context: BusinessExecutionContext,
      rawInput: ListCalendarEventsInput,
      callOptions?: { signal?: AbortSignal },
    ): Promise<BusinessCallResult<ListCalendarEventsOutput>> {
      const parsed = ListCalendarEventsInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询日程参数无效', retryable: false } }
      }
      try {
        const owner = normalizeOwner(context.ownerId)
        const conditions = [sql`user_id = ${owner}`, sql`deleted_at IS NULL`]
        if (parsed.data.from) conditions.push(sql`date >= ${parsed.data.from}`)
        if (parsed.data.to) conditions.push(sql`date <= ${parsed.data.to}`)
        if (parsed.data.type) conditions.push(sql`type = ${parsed.data.type}`)
        const whereClause = sql.join(conditions, sql` AND `)
        callOptions?.signal?.throwIfAborted()
        const result = await sql<{
          id: number
          title: string
          date: string
          time: string | null
          end_time: string | null
          type: string
          project_id: number | null
          description: string | null
          version: number
        }>`SELECT id, title, date, time, end_time, type, project_id, description, version
           FROM calendar_events
           WHERE ${whereClause}
           ORDER BY date ASC, id ASC
           LIMIT ${parsed.data.limit}`.execute(core.db)
        callOptions?.signal?.throwIfAborted()
        return {
          ok: true,
          replayed: false,
          value: {
            events: result.rows.map(row => ({
              id: Number(row.id),
              title: row.title,
              date: row.date,
              time: row.time ?? null,
              endTime: row.end_time ?? null,
              type: row.type,
              projectId: row.project_id === null ? null : Number(row.project_id),
              description: row.description ?? null,
              version: Number(row.version ?? 1),
            })),
          },
        }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async createEvent(
      context: BusinessExecutionContext,
      rawInput: CreateCalendarEventInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<CreateCalendarEventOutput>> {
      const parsed = CreateCalendarEventInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '创建日程参数无效', retryable: false } }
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
        const outcome = await core.operationWithTransaction<CreateCalendarEventOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          CALENDAR_CREATE_EVENT_METHOD,
          {
            title: parsed.data.title,
            date: parsed.data.date,
            time: parsed.data.time ?? null,
            endTime: parsed.data.endTime ?? null,
            type: parsed.data.type,
            projectId: parsed.data.projectId ?? null,
            description: parsed.data.description ?? null,
          },
          async (tx, owner) => {
            if (parsed.data.projectId !== undefined && parsed.data.projectId !== null) {
              const found = await tx
                .selectFrom('projects')
                .select('id')
                .where('id', '=', parsed.data.projectId)
                .where('user_id', '=', owner)
                .where('deleted_at', 'is', null)
                .executeTakeFirst()
              if (!found) throw new CoreError('not_found', '关联项目不存在或不属于当前账号')
            }
            const inserted = await tx
              .insertInto('calendar_events')
              .values({
                user_id: owner,
                title: parsed.data.title,
                date: parsed.data.date,
                time: parsed.data.time ?? null,
                end_time: parsed.data.endTime ?? null,
                type: parsed.data.type,
                contact_name: null,
                project_id: parsed.data.projectId ?? null,
                description: parsed.data.description ?? null,
                version: 1,
                created_at: databaseTime(nowUtc(), core.backend),
                deleted_at: null,
                idempotency_key: null,
                idempotency_fingerprint: null,
              })
              .returning(['id', 'title', 'date', 'version'])
              .executeTakeFirstOrThrow()
            return {
              eventId: Number(inserted.id),
              title: inserted.title,
              date: inserted.date,
              version: Number(inserted.version),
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
    async updateEvent(
      context: BusinessExecutionContext,
      rawInput: UpdateCalendarEventInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<UpdateCalendarEventOutput>> {
      const parsed = UpdateCalendarEventInputSchema.safeParse(rawInput)
      if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '更新日程参数无效', retryable: false } }
      if (!callOptions.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return { ok: false, error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false } }
        }
      }
      try {
        const outcome = await core.operationWithTransaction<UpdateCalendarEventOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          CALENDAR_UPDATE_EVENT_METHOD,
          parsed.data,
          async (tx, owner) => {
            const current = await tx
              .selectFrom('calendar_events')
              .select(['id', 'version'])
              .where('id', '=', parsed.data.eventId)
              .where('user_id', '=', owner)
              .where('deleted_at', 'is', null)
              .executeTakeFirst()
            if (!current) throw new CoreError('not_found', '日程不存在或不属于当前账号')
            if (parsed.data.expectedVersion !== undefined && Number(current.version) !== parsed.data.expectedVersion) {
              throw new CoreError('conflict', '日程版本已变更')
            }
            if (parsed.data.projectId !== undefined && parsed.data.projectId !== null) {
              const found = await tx
                .selectFrom('projects')
                .select('id')
                .where('id', '=', parsed.data.projectId)
                .where('user_id', '=', owner)
                .where('deleted_at', 'is', null)
                .executeTakeFirst()
              if (!found) throw new CoreError('not_found', '关联项目不存在或不属于当前账号')
            }
            const nextVersion = Number(current.version) + 1
            const patch: Record<string, unknown> = { version: nextVersion }
            if (parsed.data.title !== undefined) patch.title = parsed.data.title
            if (parsed.data.date !== undefined) patch.date = parsed.data.date
            if (parsed.data.time !== undefined) patch.time = parsed.data.time
            if (parsed.data.endTime !== undefined) patch.end_time = parsed.data.endTime
            if (parsed.data.type !== undefined) patch.type = parsed.data.type
            if (parsed.data.projectId !== undefined) patch.project_id = parsed.data.projectId
            if (parsed.data.description !== undefined) patch.description = parsed.data.description
            const updated = await tx
              .updateTable('calendar_events')
              .set(patch)
              .where('id', '=', parsed.data.eventId)
              .where('user_id', '=', owner)
              .where('version', '=', Number(current.version))
              .where('deleted_at', 'is', null)
              .executeTakeFirst()
            if (Number(updated.numUpdatedRows) !== 1) throw new CoreError('conflict', '日程版本已变更')
            return { eventId: parsed.data.eventId, version: nextVersion }
          },
          { signal: callOptions.signal },
        )
        return { ok: true, replayed: outcome.replayed, value: outcome.result, receiptId: callOptions.operationId }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async deleteEvent(
      context: BusinessExecutionContext,
      rawInput: DeleteCalendarEventInput,
      callOptions: { operationId: string; confirmationReceiptId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<DeleteCalendarEventOutput>> {
      const parsed = DeleteCalendarEventInputSchema.safeParse(rawInput)
      if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '删除日程参数无效', retryable: false } }
      if (!callOptions.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      if (!callOptions.confirmationReceiptId.trim()) {
        return { ok: false, error: { code: 'forbidden', message: '删除日程必须通过用户确认门', retryable: false } }
      }
      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return { ok: false, error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false } }
        }
      }
      try {
        const outcome = await core.operationWithTransaction<DeleteCalendarEventOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          CALENDAR_DELETE_EVENT_METHOD,
          { ...parsed.data, confirmationReceiptId: callOptions.confirmationReceiptId },
          async (tx, owner) => {
            const current = await tx
              .selectFrom('calendar_events')
              .select(['id', 'version'])
              .where('id', '=', parsed.data.eventId)
              .where('user_id', '=', owner)
              .where('deleted_at', 'is', null)
              .executeTakeFirst()
            if (!current) throw new CoreError('not_found', '日程不存在或不属于当前账号')
            if (parsed.data.expectedVersion !== undefined && Number(current.version) !== parsed.data.expectedVersion) {
              throw new CoreError('conflict', '日程版本已变更')
            }
            const deleted = await tx
              .updateTable('calendar_events')
              .set({ deleted_at: databaseTime(nowUtc(), core.backend), version: Number(current.version) + 1 })
              .where('id', '=', parsed.data.eventId)
              .where('user_id', '=', owner)
              .where('version', '=', Number(current.version))
              .where('deleted_at', 'is', null)
              .executeTakeFirst()
            if (Number(deleted.numUpdatedRows) !== 1) throw new CoreError('conflict', '日程版本已变更')
            return { eventId: parsed.data.eventId, canRestore: true }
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
