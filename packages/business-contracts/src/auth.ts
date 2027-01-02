import { z } from 'zod'

/** 业务契约协议版本号。破坏性变更须递增版本。 */
export const BUSINESS_PROTOCOL_VERSION = 1 as const

/** 宿主传递的可信执行上下文。Core 仍必须二次校验 owner 与资源归属。 */
export const BusinessExecutionContextSchema = z.strictObject({
  ownerId: z.string().trim().min(1).max(64),
  sessionId: z.string().trim().min(1).max(64),
  runId: z.string().trim().min(1).max(128),
  generation: z.number().int().positive().safe(),
  scopes: z.array(z.string().trim().min(1).max(64)).max(64).default([]),
})
export type BusinessExecutionContext = z.infer<typeof BusinessExecutionContextSchema>

/** 稳定 JSON 序列化，用于生成跨平台一致的操作参数摘要。 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('参数摘要不支持非有限数值')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) return '[' + value.map(item => canonicalJson(item)).join(',') + ']'
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    return '{' + entries.map(([key, entry]) => JSON.stringify(key) + ':' + canonicalJson(entry)).join(',') + '}'
  }
  throw new TypeError(`参数摘要不支持类型: ${typeof value}`)
}

/** 业务操作调用信封：绑定版本、方法、稳定操作 ID 与目标资源版本。 */
export const BusinessOperationEnvelopeSchema = z.strictObject({
  protocolVersion: z.literal(BUSINESS_PROTOCOL_VERSION),
  operationId: z.string().trim().min(1).max(128),
  method: z.string().trim().min(1).max(128),
  targetVersion: z.number().int().nonnegative().safe().optional(),
  context: BusinessExecutionContextSchema,
  params: z.unknown(),
})
export type BusinessOperationEnvelope = z.infer<typeof BusinessOperationEnvelopeSchema>

/** 业务操作收据：用于幂等重放与断线核对。 */
export const BusinessOperationReceiptSchema = z.strictObject({
  operationId: z.string().min(1).max(128),
  method: z.string().min(1).max(128),
  fingerprint: z.string().min(1).max(128),
  replayed: z.boolean(),
  result: z.unknown(),
})
export type BusinessOperationReceipt = z.infer<typeof BusinessOperationReceiptSchema>
