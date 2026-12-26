import {
  CLIENT_CREATE_METHOD,
  CreateClientInputSchema,
  ListClientsInputSchema,
  type BusinessCallResult,
  type BusinessExecutionContext,
  type ClientBusinessPort,
  type CreateClientInput,
  type CreateClientOutput,
  type ListClientsInput,
  type ListClientsOutput,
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
  }
}
