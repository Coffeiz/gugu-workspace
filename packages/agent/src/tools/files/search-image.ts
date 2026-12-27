import { createHash } from 'node:crypto'
import { validateImageSize } from '@gugu/model-gateway/providers/image-search/input'
import type { ToolCall, ToolResult } from '../../models.js'
import { MAX_DESKTOP_SEARCH_IMAGE_BYTES } from '../../search-contracts.js'
import type { ConfirmationClaimReference, createConfirmationGate } from '../confirmation.js'
import type { ToolScope } from '../contracts.js'
import { MediaFileSizeError } from './media-file.js'
import { readMediaSource, type OpenMediaSource } from './media-source.js'

export interface SearchFileAccess {
  open: OpenMediaSource
  authorize(scope: ToolScope): Promise<boolean>
  automatic(): Promise<boolean>
  confirmation?: {
    gate: ReturnType<typeof createConfirmationGate>
    claim(ref: ConfirmationClaimReference, signal: AbortSignal): Promise<boolean>
  }
}

const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
export function searchUploadSummary(provider: string) {
  return `将向${provider === 'deepseek' ? ' DeepSeek' : '百度千帆'} 发送一张本地图片进行搜索，可能产生费用`
}

/** 先读已授权文件，再确认外发。确认回放重新打开并比对内容，不把路径交给供应商。 */
export async function prepareSearchFile(access: SearchFileAccess, path: string, scope: ToolScope, call: ToolCall,
  provider: string, version: string): Promise<{ bytes: Buffer; fingerprint: string } | { error: string }
    | Extract<ToolResult, { kind: 'waiting' }>> {
  const denied = { error: '图片、配置或授权已变化，请重新发起图片搜索' }
  try {
    if (!await access.authorize(scope)) return denied
    const source = await readMediaSource(access.open, { path }, { ...scope, resolution: null }, call, MAX_DESKTOP_SEARCH_IMAGE_BYTES)
    if (!source || !('bytes' in source)) return { error: '无法读取图片，请检查文件路径和工作区授权' }
    const invalid = validateImageSize(source.bytes, provider === 'deepseek')
    if (invalid) return { error: invalid }
    const fingerprint = hash(source.bytes)
    if (scope.resolution || !await access.automatic()) {
      const confirmation = access.confirmation
      if (!confirmation) return { error: '当前渠道无法确认图片外发，请在主会话发起搜索' }
      const args = hash(JSON.stringify(call.input))
      const snapshot = { targetsDigest: fingerprint, versionsDigest: hash(JSON.stringify([provider, version])),
        targetRefs: { image: [fingerprint] }, displaySummary: searchUploadSummary(provider) }
      if (!scope.resolution) {
        const pending = await confirmation.gate.prepare(call, scope, args, snapshot)
        return pending.ok ? { kind: 'waiting' as const, interaction: pending.value } : denied
      }
      const verified = await confirmation.gate.verify(call, scope, args, snapshot)
      if (!verified.ok || !await confirmation.claim(verified.value, scope.signal)) return denied
    }
    scope.signal.throwIfAborted()
    return await access.authorize(scope) ? { bytes: source.bytes, fingerprint } : denied
  } catch (error) {
    scope.signal.throwIfAborted()
    return { error: error instanceof MediaFileSizeError ? '图片超过 4 MiB 限制' : '图片读取或授权失败，请重新发起搜索' }
  }
}
