import type { HarnessUsage } from '@gugu/model-gateway/providers/usage-quota'
export type { HarnessUsage as AgentUsageData, QuotaWindow as UsageQuotaWindow } from '@gugu/model-gateway/providers/usage-quota'
import { z } from 'zod'
import type { PreparedToolDefinition, RunIdentity, ToolResult } from '../../models.js'
import type { ToolDefinition } from '../contracts.js'
import { collaborationText } from './input.js'

export type AgentUsageStatus = 'ok' | 'pending' | 'unavailable' | 'unsupported'

export interface AgentUsageItem {
  driver: string
  status: AgentUsageStatus
  usage?: HarnessUsage
  updated_at?: string
  expired?: boolean
  refreshing?: boolean
  failed?: boolean
  message?: string
}

export interface AgentUsageResult {
  items: AgentUsageItem[]
}

/** 由宿主注入的只读额度查询端口。仅允许缓存读，不得暴露强制刷新。 */
export interface AgentUsagePort {
  /** 返回当前在线且支持 usage 采集的驱动 ID 列表；null 表示宿主不支持该能力。 */
  drivers(identity: RunIdentity, signal?: AbortSignal): Promise<string[] | null>
  /** 读取缓存快照。省略 driver 表示查询所有在线且支持的驱动。 */
  read(identity: RunIdentity, input: { driver?: string | string[] }, signal: AbortSignal): Promise<AgentUsageResult>
}

export const agentUsageInputSchema = z.strictObject({
  driver: z.union([
    collaborationText(64),
    z.array(collaborationText(64)).min(1).max(16),
  ]).optional(),
})

export type AgentUsageInput = z.infer<typeof agentUsageInputSchema>

export const AGENT_USAGE_PENDING_MESSAGE = '正在刷新，请稍后重试'

export const agentUsageDescription = '只读查询外部 Agent 额度缓存。driver 取自 agent_list，省略查全部在线支持的驱动。remaining 是剩余百分比，window 是周期，reset_in 是查询时距重置的时长，reset_at 是绝对时间。credits 是积分，reset_credits 是重置券次数，钱包按币种计。缺失不代表零，pending 请稍后再查，不强制刷新。'

export const agentUsageDefinition: PreparedToolDefinition = {
  name: 'agent_usage',
  schema: {
    type: 'function',
    function: {
      name: 'agent_usage',
      description: agentUsageDescription,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          driver: {
            anyOf: [
              { type: 'string', minLength: 1, maxLength: 64 },
              { type: 'array', minItems: 1, maxItems: 16, items: { type: 'string', minLength: 1, maxLength: 64 } },
            ],
            description: '复用 agent_list 输出的 driver 值；可传单个或数组，省略则返回所有在线且支持额度查询的驱动。',
          },
        },
      },
    },
  },
}

/** 规范化输出项，严格区分实测值与缺失：仅 status==='ok' 且存在 usage 时保留 usage，绝不以 0 冒充缺失。 */
export function normalizeAgentUsageItem(item: AgentUsageItem): AgentUsageItem {
  if (item.status === 'ok' && item.usage) {
    return {
      driver: item.driver,
      status: 'ok',
      usage: item.usage,
      ...(item.updated_at !== undefined ? { updated_at: item.updated_at } : {}),
      ...(item.expired !== undefined ? { expired: item.expired } : {}),
      ...(item.refreshing !== undefined ? { refreshing: item.refreshing } : {}),
      ...(item.failed !== undefined ? { failed: item.failed } : {}),
      ...(item.message !== undefined ? { message: item.message } : {}),
    }
  }
  const status: AgentUsageStatus = item.status === 'ok' ? 'pending' : item.status
  return {
    driver: item.driver,
    status,
    ...(item.refreshing !== undefined ? { refreshing: item.refreshing } : {}),
    ...(item.failed !== undefined ? { failed: item.failed } : {}),
    ...(status === 'pending'
      ? { message: item.message ?? AGENT_USAGE_PENDING_MESSAGE }
      : item.message !== undefined
        ? { message: item.message }
        : {}),
  }
}

export function createAgentUsageTool(port: AgentUsagePort): ToolDefinition {
  return {
    definition: agentUsageDefinition,
    effect: 'read',
    destructive: false,
    validate: (input) => agentUsageInputSchema.safeParse(input),
    async execute(input, scope): Promise<ToolResult> {
      const parsed = agentUsageInputSchema.safeParse(input)
      if (!parsed.success) {
        return { kind: 'completed', successful: false, mutated: false, value: { error: '额度查询参数无效' } }
      }
      scope.signal.throwIfAborted()
      const result = await port.read(scope.identity, parsed.data, scope.signal)
      scope.signal.throwIfAborted()
      const items = result.items.map(normalizeAgentUsageItem)
      return {
        kind: 'completed',
        successful: true,
        mutated: false,
        value: {
          items,
          ...(items.some(item => item.usage?.type === 'quota') && { queried_at: new Date().toISOString() }),
        },
      }
    },
  }
}
