import { sql } from 'kysely'
import {
  CANVAS_CREATE_METHOD,
  CreateCanvasInputSchema,
  CreateNoteInputSchema,
  ListCanvasesInputSchema,
  NOTE_CREATE_METHOD,
  SearchNotesInputSchema,
  type BusinessCallResult,
  type BusinessExecutionContext,
  type CanvasBusinessPort,
  type CreateCanvasInput,
  type CreateCanvasOutput,
  type CreateNoteInput,
  type CreateNoteOutput,
  type ListCanvasesInput,
  type ListCanvasesOutput,
  type NoteBusinessPort,
  type SearchNotesInput,
  type SearchNotesOutput,
} from '@gugu/business-contracts'
import { CoreError, dataContext } from '../contracts/index.js'
import { databaseTime, nowUtc } from '../data/codec.js'
import type { SqlDataRuntime } from '../data/runtime.js'

export interface CoreMindSliceOptions {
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
  return { ok: false, error: { code: 'internal_error', message: '笔记/画布操作失败', retryable: false } }
}

function ownerKey(core: SqlDataRuntime, raw: string) {
  const normalized = dataContext(raw).ownerId
  return core.backend === 'sqlite' ? normalized.replaceAll('-', '') : normalized
}

/** Core 侧笔记读写垂直切片实现（mind_nodes + core_operation_receipts）。 */
export function createCoreNoteSlicePort(
  core: SqlDataRuntime,
  options: CoreMindSliceOptions = {},
): NoteBusinessPort {
  return {
    async searchNotes(
      context: BusinessExecutionContext,
      rawInput: SearchNotesInput,
      callOptions?: { signal?: AbortSignal },
    ): Promise<BusinessCallResult<SearchNotesOutput>> {
      const parsed = SearchNotesInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '检索笔记参数无效', retryable: false } }
      }
      try {
        const owner = ownerKey(core, context.ownerId)
        callOptions?.signal?.throwIfAborted()
        const pattern = `%${parsed.data.query}%`
        const filter = parsed.data.query
          ? core.backend === 'postgres'
            ? sql` AND (title ILIKE ${pattern} OR content_plain ILIKE ${pattern})`
            : sql` AND (lower(coalesce(title,'')) LIKE lower(${pattern}) OR lower(content_plain) LIKE lower(${pattern}))`
          : sql``
        const result = await sql<{
          id: number
          title: string | null
          content_plain: string
          color: string | null
          version: number
        }>`SELECT id, title, content_plain, color, version
           FROM mind_nodes
           WHERE user_id = ${owner} AND deleted_at IS NULL AND kind <> 'ref'${filter}
           ORDER BY updated_at DESC, id DESC
           LIMIT ${parsed.data.limit}`.execute(core.db)
        callOptions?.signal?.throwIfAborted()
        return {
          ok: true,
          replayed: false,
          value: {
            notes: result.rows.map(row => ({
              id: Number(row.id),
              title: row.title ?? null,
              contentPlain: row.content_plain,
              color: row.color ?? null,
              version: Number(row.version ?? 1),
            })),
          },
        }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async createNote(
      context: BusinessExecutionContext,
      rawInput: CreateNoteInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<CreateNoteOutput>> {
      const parsed = CreateNoteInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '新建笔记参数无效', retryable: false } }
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
        const outcome = await core.operationWithTransaction<CreateNoteOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          NOTE_CREATE_METHOD,
          {
            title: parsed.data.title ?? null,
            contentMd: parsed.data.contentMd,
            color: parsed.data.color ?? null,
          },
          async (tx, owner) => {
            const now = databaseTime(nowUtc(), core.backend)
            const contentPlain = parsed.data.contentMd.replace(/[#>*_`~]/gu, '').trim()
            const inserted = await sql<{ id: number; title: string | null; version: number }>`
              INSERT INTO mind_nodes (
                user_id, kind, title, content_md, content_plain, color,
                ref_type, ref_id, ref_snapshot, origin, version,
                captured_at, created_at, updated_at
              ) VALUES (
                ${owner}, 'note', ${parsed.data.title ?? null}, ${parsed.data.contentMd},
                ${contentPlain}, ${parsed.data.color ?? null},
                NULL, NULL, NULL, 'agent', 1,
                ${now}, ${now}, ${now}
              ) RETURNING id, title, version
            `.execute(tx)
            const row = inserted.rows[0]!
            return { noteId: Number(row.id), title: row.title ?? null, version: Number(row.version) }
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

/** Core 侧画布读写垂直切片实现（mind_maps + core_operation_receipts）。 */
export function createCoreCanvasSlicePort(
  core: SqlDataRuntime,
  options: CoreMindSliceOptions = {},
): CanvasBusinessPort {
  return {
    async listCanvases(
      context: BusinessExecutionContext,
      rawInput: ListCanvasesInput,
      callOptions?: { signal?: AbortSignal },
    ): Promise<BusinessCallResult<ListCanvasesOutput>> {
      const parsed = ListCanvasesInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询画布参数无效', retryable: false } }
      }
      try {
        const owner = ownerKey(core, context.ownerId)
        callOptions?.signal?.throwIfAborted()
        const filter = parsed.data.projectId !== undefined ? sql` AND project_id = ${parsed.data.projectId}` : sql``
        const result = await sql<{ id: number; title: string; project_id: number | null }>`
          SELECT id, title, project_id
          FROM mind_maps
          WHERE user_id = ${owner} AND deleted_at IS NULL${filter}
          ORDER BY updated_at DESC, id DESC
        `.execute(core.db)
        callOptions?.signal?.throwIfAborted()
        return {
          ok: true,
          replayed: false,
          value: {
            canvases: result.rows.map(row => ({
              id: Number(row.id),
              title: row.title,
              projectId: row.project_id === null ? null : Number(row.project_id),
            })),
          },
        }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async createCanvas(
      context: BusinessExecutionContext,
      rawInput: CreateCanvasInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<CreateCanvasOutput>> {
      const parsed = CreateCanvasInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '新建画布参数无效', retryable: false } }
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
        const outcome = await core.operationWithTransaction<CreateCanvasOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          CANVAS_CREATE_METHOD,
          { title: parsed.data.title, projectId: parsed.data.projectId ?? null },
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
            const now = databaseTime(nowUtc(), core.backend)
            const inserted = await sql<{ id: number; title: string; project_id: number | null }>`
              INSERT INTO mind_maps (user_id, title, project_id, data_json, created_at, updated_at)
              VALUES (${owner}, ${parsed.data.title}, ${parsed.data.projectId ?? null}, '{}', ${now}, ${now})
              RETURNING id, title, project_id
            `.execute(tx)
            const row = inserted.rows[0]!
            return {
              canvasId: Number(row.id),
              title: row.title,
              projectId: row.project_id === null ? null : Number(row.project_id),
            }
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
