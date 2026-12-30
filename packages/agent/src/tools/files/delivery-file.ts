import type { BigIntStats } from 'node:fs'
import { localFileRevision } from '@gugu/fs/node'

/** 仅由宿主从已授权的文件生成，不接受工具参数提供的版本。 */
export function deliveryFile(info: BigIntStats) {
  return { revision: localFileRevision(info), size: Number(info.size) }
}
export type DeliveryFile = ReturnType<typeof deliveryFile>

export function parseDeliveryFile(value: unknown): DeliveryFile | undefined {
  if (!value || typeof value !== 'object' || !('revision' in value) || !('size' in value)) return
  const { revision, size } = value
  if (typeof revision === 'string' && /^[a-f0-9]{64}$/u.test(revision)
    && typeof size === 'number' && Number.isSafeInteger(size) && size >= 0) return { revision, size }
}

// 宿主另行限定账号、会话、Run 和投递目标。来源用于区分同一次调用里的不同项。
export type DeliveryInvocation = { roundId: string; toolCallId: string }
export function deliveryCallKey(source: string, { roundId, toolCallId }: DeliveryInvocation) {
  if (!roundId || !toolCallId || !source) throw new Error('文件投递缺少调用标识或来源')
  return ['file-call-v1', roundId, toolCallId, source] as const
}

const messages = {
  file_unavailable: '文件不存在或不可访问，请核对完整路径和访问权限。',
  file_empty: '文件为空，请写入内容后再发送。',
  file_too_large: '文件超过当前平台的大小限制，请缩小文件后再发送。',
  file_changed: '文件已变化，请核对最新版本后再发送。',
  platform_rejected: '平台拒绝发送文件，请核对平台限制。',
  delivery_failed: '文件未能投递，请检查发送权限和渠道状态。',
}
export function imFailure(error_code: keyof typeof messages) {
  return { status: 'failed' as const, error_code, message: messages[error_code] }
}
export function checkDeliveryFile(file: DeliveryFile, maxBytes: number) {
  if (!file.size) return imFailure('file_empty')
  if (file.size > maxBytes) return imFailure('file_too_large')
}
