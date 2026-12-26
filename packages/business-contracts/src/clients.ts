import { z } from 'zod'
import { BUSINESS_PROTOCOL_VERSION, type BusinessExecutionContext } from './auth.js'
import type { BusinessCallResult } from './projects.js'

export const CLIENT_LIST_METHOD = 'clients.list' as const
export const CLIENT_CREATE_METHOD = 'clients.create' as const

export const ClientSummarySchema = z.strictObject({
  id: z.number().int().positive().safe(),
  name: z.string().min(1).max(200),
  email: z.string().max(300).nullable(),
  phone: z.string().max(50).nullable(),
  notes: z.string(),
})
export type ClientSummary = z.infer<typeof ClientSummarySchema>

export const ListClientsInputSchema = z.strictObject({})
export type ListClientsInput = z.infer<typeof ListClientsInputSchema>

export const ListClientsOutputSchema = z.strictObject({
  clients: z.array(ClientSummarySchema),
})
export type ListClientsOutput = z.infer<typeof ListClientsOutputSchema>

export const CreateClientInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().max(300).nullable().optional(),
  phone: z.string().trim().max(50).nullable().optional(),
  notes: z.string().max(5000).default(''),
})
export type CreateClientInput = z.infer<typeof CreateClientInputSchema>

export const CreateClientOutputSchema = z.strictObject({
  clientId: z.number().int().positive().safe(),
  name: z.string().min(1).max(200),
})
export type CreateClientOutput = z.infer<typeof CreateClientOutputSchema>

/** 联系人业务切片端口：由 Core / 宿主实现，Agent 工具只依赖此契约。 */
export interface ClientBusinessPort {
  listClients(
    context: BusinessExecutionContext,
    input: ListClientsInput,
    options?: { signal?: AbortSignal },
  ): Promise<BusinessCallResult<ListClientsOutput>>
  createClient(
    context: BusinessExecutionContext,
    input: CreateClientInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<CreateClientOutput>>
}

export const CLIENT_SLICE_METHODS = {
  protocolVersion: BUSINESS_PROTOCOL_VERSION,
  list: CLIENT_LIST_METHOD,
  create: CLIENT_CREATE_METHOD,
} as const
