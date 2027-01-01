import { createHash } from 'node:crypto'
import { stableJson } from '@gugu/model-gateway/projection'

/** 快照读写、模型上下文和最终历史投影使用相同的规范化摘要。 */
export function canonicalHistoryDigest(value: unknown) {
  return digestEncodedHistory(stableJson(value))
}

export function digestEncodedHistory(encoded: string) {
  return createHash('sha256').update(encoded).digest('hex')
}
