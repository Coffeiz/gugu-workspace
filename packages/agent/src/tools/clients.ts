import {
  CLIENT_CREATE_METHOD,
  CLIENT_LIST_METHOD,
  CreateClientInputSchema,
  ListClientsInputSchema,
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

  return [listClientsTool, createClientTool]
}
