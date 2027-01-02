import {
  CLIENT_CREATE_METHOD,
  CLIENT_DELETE_METHOD,
  CLIENT_UPDATE_METHOD,
  CreateClientInputSchema,
  DeleteClientInputSchema,
  ListClientsInputSchema,
  UpdateClientInputSchema,
  type BusinessCallResult,
  type BusinessExecutionContext,
  type ClientBusinessPort,
  type CreateClientInput,
  type CreateClientOutput,
  type DeleteClientInput,
  type DeleteClientOutput,
  type ListClientsInput,
  type ListClientsOutput,
  type UpdateClientInput,
  type UpdateClientOutput,
} from '@gugu/business-contracts'
import { CoreError, dataContext } from '../contracts/index.js'
import { nowUtc } from '../data/codec.js'
import type { SqlDataRuntime } from '../data/runtime.js'
import { SqlClientRepository } from './repository.js'

export interface CoreClientSliceOptions {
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
  return { ok: false, error: { code: 'internal_error', message: '联系人操作失败', retryable: false } }
}

/** Core 侧联系人读写垂直切片实现，直接复用 SqlDataRuntime 与 core_operation_receipts。 */
export function createCoreClientSlicePort(
  core: SqlDataRuntime,
  options: CoreClientSliceOptions = {},
): ClientBusinessPort {
  return {
    async listClients(
      context: BusinessExecutionContext,
      rawInput: ListClientsInput,
      callOptions?: { signal?: AbortSignal },
    ): Promise<BusinessCallResult<ListClientsOutput>> {
      const parsed = ListClientsInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询联系人参数无效', retryable: false } }
      }
      try {
        const rows = await core.transaction(
          dataContext(context.ownerId),
          data => data.clients.list(),
          { signal: callOptions?.signal },
        )
        return {
          ok: true,
          replayed: false,
          value: {
            clients: rows.map(row => ({
              id: row.id,
              name: row.name,
              email: row.email ?? null,
              phone: row.phone ?? null,
              notes: row.notes ?? '',
            })),
          },
        }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async createClient(
      context: BusinessExecutionContext,
      rawInput: CreateClientInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<CreateClientOutput>> {
      const parsed = CreateClientInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '新建联系人参数无效', retryable: false } }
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
        const outcome = await core.operationWithTransaction<CreateClientOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          CLIENT_CREATE_METHOD,
          {
            name: parsed.data.name,
            email: parsed.data.email ?? null,
            phone: parsed.data.phone ?? null,
            notes: parsed.data.notes,
          },
          async (tx, owner) => {
            const repository = new SqlClientRepository(tx, owner, core.backend, nowUtc)
            const created = await repository.create({
              name: parsed.data.name,
              email: parsed.data.email ?? null,
              phone: parsed.data.phone ?? null,
              notes: parsed.data.notes,
            })
            return { clientId: created.id, name: created.name }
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
    async updateClient(
      context: BusinessExecutionContext,
      rawInput: UpdateClientInput,
      callOptions: { operationId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<UpdateClientOutput>> {
      const parsed = UpdateClientInputSchema.safeParse(rawInput)
      if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '更新联系人参数无效', retryable: false } }
      if (!callOptions.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return { ok: false, error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false } }
        }
      }
      try {
        const outcome = await core.operationWithTransaction<UpdateClientOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          CLIENT_UPDATE_METHOD,
          parsed.data,
          async (tx, owner) => {
            const repository = new SqlClientRepository(tx, owner, core.backend, nowUtc)
            const current = await repository.get(parsed.data.clientId)
            if (!current) throw new CoreError('not_found', '联系人不存在或不属于当前账号')
            const patch: Record<string, unknown> = {}
            if (parsed.data.name !== undefined) patch.name = parsed.data.name
            if (parsed.data.email !== undefined) patch.email = parsed.data.email
            if (parsed.data.phone !== undefined) patch.phone = parsed.data.phone
            if (parsed.data.notes !== undefined) patch.notes = parsed.data.notes
            const updated = await repository.update(current.id, patch)
            if (!updated) throw new CoreError('not_found', '联系人不存在或不属于当前账号')
            return { clientId: current.id, name: parsed.data.name ?? current.name }
          },
          { signal: callOptions.signal },
        )
        return { ok: true, replayed: outcome.replayed, value: outcome.result, receiptId: callOptions.operationId }
      } catch (error) {
        return mapCoreError(error)
      }
    },

    async deleteClient(
      context: BusinessExecutionContext,
      rawInput: DeleteClientInput,
      callOptions: { operationId: string; confirmationReceiptId: string; signal?: AbortSignal },
    ): Promise<BusinessCallResult<DeleteClientOutput>> {
      const parsed = DeleteClientInputSchema.safeParse(rawInput)
      if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '删除联系人参数无效', retryable: false } }
      if (!callOptions.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      if (!callOptions.confirmationReceiptId.trim()) {
        return { ok: false, error: { code: 'forbidden', message: '删除联系人必须通过用户确认门', retryable: false } }
      }
      if (options.currentGeneration) {
        const active = await options.currentGeneration(context.ownerId, context.runId)
        if (active !== null && context.generation < active) {
          return { ok: false, error: { code: 'stale_generation', message: '当前执行代次已过期，拒绝旧请求写入', retryable: false } }
        }
      }
      try {
        const outcome = await core.operationWithTransaction<DeleteClientOutput>(
          dataContext(context.ownerId),
          callOptions.operationId,
          CLIENT_DELETE_METHOD,
          { ...parsed.data, confirmationReceiptId: callOptions.confirmationReceiptId },
          async (tx, owner) => {
            const repository = new SqlClientRepository(tx, owner, core.backend, nowUtc)
            const current = await repository.get(parsed.data.clientId)
            if (!current) throw new CoreError('not_found', '联系人不存在或不属于当前账号')
            const deleted = await repository.delete(current.id)
            if (!deleted) throw new CoreError('not_found', '联系人不存在或不属于当前账号')
            return { clientId: current.id, deleted: true }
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
