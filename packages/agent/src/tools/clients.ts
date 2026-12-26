import {
  CLIENT_CREATE_METHOD,
  CLIENT_DELETE_METHOD,
  CLIENT_LIST_METHOD,
  CLIENT_UPDATE_METHOD,
  CreateClientInputSchema,
  DeleteClientInputSchema,
  ListClientsInputSchema,
  UpdateClientInputSchema,
  type ClientBusinessPort,
} from '@gugu/business-contracts'
import type { AgentSliceTool } from './index.js'

/** 联系人读写垂直切片工具：仅依赖 @gugu/business-contracts。 */
export function createClientSliceTools(port: ClientBusinessPort): readonly AgentSliceTool[] {
  const listClientsTool: AgentSliceTool = {
    name: 'list_contacts',
    method: CLIENT_LIST_METHOD,
    description: '列出当前账号的所有联系人。',
    effect: 'read',
    parseInput(rawInput) {
      return ListClientsInputSchema.parse(rawInput ?? {})
    },
    async execute(context, rawInput, options) {
      const parsed = ListClientsInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询联系人参数无效', retryable: false } }
      }
      return port.listClients(context, parsed.data, { signal: options.signal })
    },
  }

  const createClientTool: AgentSliceTool = {
    name: 'create_contact',
    method: CLIENT_CREATE_METHOD,
    description: '新建联系人，要求稳定 operationId 实现幂等去重。',
    effect: 'write',
    parseInput(rawInput) {
      return CreateClientInputSchema.parse(rawInput)
    },
    async execute(context, rawInput, options) {
      const parsed = CreateClientInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '新建联系人参数无效', retryable: false } }
      }
      if (!options.operationId.trim()) {
        return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      }
      return port.createClient(context, parsed.data, { operationId: options.operationId, signal: options.signal })
    },
  }

  const tools: AgentSliceTool[] = [listClientsTool, createClientTool]

  if (port.updateClient) {
    const updateClient = port.updateClient.bind(port)
    tools.push({
      name: 'update_contact',
      method: CLIENT_UPDATE_METHOD,
      description: '更新指定联系人字段，要求稳定 operationId 实现幂等去重。',
      effect: 'write',
      parseInput: rawInput => UpdateClientInputSchema.parse(rawInput),
      async execute(context, rawInput, options) {
        const parsed = UpdateClientInputSchema.safeParse(rawInput)
        if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '更新联系人参数无效', retryable: false } }
        if (!options.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
        return updateClient(context, parsed.data, { operationId: options.operationId, signal: options.signal })
      },
    })
  }

  if (port.deleteClient) {
    const deleteClient = port.deleteClient.bind(port)
    tools.push({
      name: 'delete_contact',
      method: CLIENT_DELETE_METHOD,
      description: '删除指定联系人；必须提供已批准的 confirmationReceiptId。',
      effect: 'write',
      destructive: true,
      parseInput: rawInput => DeleteClientInputSchema.parse(rawInput),
      async execute(context, rawInput, options) {
        const parsed = DeleteClientInputSchema.safeParse(rawInput)
        if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '删除联系人参数无效', retryable: false } }
        if (!options.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
        if (!options.confirmationReceiptId?.trim()) {
          return { ok: false, error: { code: 'forbidden', message: '删除联系人必须通过用户确认门', retryable: false } }
        }
        return deleteClient(context, parsed.data, {
          operationId: options.operationId,
          confirmationReceiptId: options.confirmationReceiptId,
          signal: options.signal,
        })
      },
    })
  }

  return tools
}
