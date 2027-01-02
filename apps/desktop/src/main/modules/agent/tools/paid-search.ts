import { dataContext } from '@gugu/core/contracts'
import type { SqlDataRuntime } from '@gugu/core/data'
import { prepareSearchFile, type SearchFileAccess } from '@gugu/agent/tools/files/search-image'
import { readMediaFile } from '@gugu/agent/tools/files/media-file'
import { createHash } from 'node:crypto'
import type { RunIdentity } from '@gugu/agent/models'
import { createDeepResearchTool, createImageSearchTool } from '@gugu/core/tools'
import { desktopDeepResearchResult, MAX_DESKTOP_SEARCH_IMAGE_BYTES } from '@gugu/agent/search-contracts'
import { openLocalFile } from '@gugu/fs/node'

export function bindDesktopPaidSearchTools(
  hostRequest: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>,
  resolveOwnedAttachment: (identity: RunIdentity, attachId: string, signal: AbortSignal) => Promise<{
    kind: string; extension: string; size_bytes: number; root: string; relativePath: string
  } | null>,
  digest: (value: unknown) => string,
  core: SqlDataRuntime,
) {
  return function paidSearchTools(recoverySignal?: AbortSignal, text = true, files?: SearchFileAccess) {
    function paidSearchOperation(identity: RunIdentity, roundId: string, callId: string) {
      const hex = digest([identity.ownerId, identity.sessionId, identity.runId, roundId, callId])
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
    }
    async function remotePaidSearch(method: string, params: Record<string, unknown>, signal?: AbortSignal) {
      const result = desktopDeepResearchResult.safeParse(await hostRequest(method, params, signal))
      return result.success ? result.data : { kind: 'unknown' as const }
    }
    function researchParams(input: { query: string; maxResults?: number; depth: string }) {
      return { query: input.query, ...(input.maxResults === undefined ? {} : { max_results: input.maxResults }), depth: input.depth }
    }
    function imageParams(input: { attachmentId: string; url: string; query?: string; region?: unknown; maxResults?: number }) {
      return {
        ...(input.attachmentId ? { attach_id: input.attachmentId } : input.url ? { image_url: input.url } : {}),
        ...(input.query ? { query: input.query } : {}), ...(input.region ? { region: input.region } : {}),
        ...(input.maxResults === undefined ? {} : { max_results: input.maxResults }),
      }
    }
    const deepResearch = createDeepResearchTool({
      search(input, scope, call) {
        return remotePaidSearch('agent.search.deep_research', {
          operation_id: paidSearchOperation(scope.identity, scope.roundId, call.id), ...researchParams(input),
        }, scope.signal)
      },
      reconcile(input, identity, call) {
        return remotePaidSearch('agent.search.deep_research', {
          operation_id: paidSearchOperation(identity, identity.roundId, call.id), ...researchParams(input), reconcile_only: true,
        }, recoverySignal ?? AbortSignal.timeout(5_000))
      },
    })
    // 只保存调用指纹和图片摘要。重启后无需重新打开可能已被替换或移走的文件。
    async function sourceReceipt(identity: RunIdentity, operation: string, args: unknown, signal: AbortSignal, fingerprint?: string) {
      const id = paidSearchOperation(identity, 'image-source', operation)
      return core.operationWithTransaction(dataContext(identity.ownerId), id, 'agent.image_search.source',
        { input: digest(args) }, async () => {
          if (!fingerprint) throw new Error('图片搜索来源收据不存在')
          return { fingerprint }
        }, { signal })
    }
    const imageSearch = createImageSearchTool({
      async search(input, scope, call) {
        if (input.path) {
          if (!files) return { kind: 'completed', successful: false, mutated: false, value: { error: '文件搜索未开放' } }
          const provider = text ? 'deepseek' : 'qianfan'
          const file = await prepareSearchFile(files, input.path, scope, call, provider, provider)
          if ('kind' in file) return file
          if ('error' in file) return { kind: 'completed', successful: false, mutated: false, value: file }
          const operation_id = paidSearchOperation(scope.identity, scope.roundId, call.id)
          const receipt = await sourceReceipt(scope.identity, operation_id, call.input, scope.signal, file.fingerprint)
          const source = receipt.replayed ? { image_digest: receipt.result.fingerprint, reconcile_only: true }
            : { expected_provider: provider, image_base64: file.bytes.toString('base64') }
          return remotePaidSearch('agent.search.image_search', { operation_id, ...imageParams(input), ...source }, scope.signal)
        }
        if (input.attachmentId) {
          const image = await resolveOwnedAttachment(scope.identity, input.attachmentId, scope.signal)
          if (image?.kind !== 'image' || !['png', 'jpeg', 'jpg'].includes(image.extension.toLowerCase()))
            return { kind: 'completed', successful: false, mutated: false, value: { error: '当前消息没有可用的 JPG 或 PNG 附件' } }
        }
        return remotePaidSearch('agent.search.image_search', {
          operation_id: paidSearchOperation(scope.identity, scope.roundId, call.id), ...imageParams(input),
        }, scope.signal)
      },
      async reconcile(input, identity, call) {
        const signal = recoverySignal ?? AbortSignal.timeout(5_000)
        let image: Record<string, unknown> = imageParams(input)
        if (input.path) {
          try {
            const operation = paidSearchOperation(identity, identity.roundId, call.id)
            const receipt = await sourceReceipt(identity, operation, call.input, signal)
            image.image_digest = receipt.result.fingerprint
          } catch { return { kind: 'unknown' } }
        }
        if (input.attachmentId) {
          const file = await resolveOwnedAttachment(identity, input.attachmentId, signal)
          if (!file || file.kind !== 'image' || file.size_bytes > MAX_DESKTOP_SEARCH_IMAGE_BYTES) return { kind: 'unknown' }
          const opened = await openLocalFile(file.root, file.relativePath)
          if (!opened) return { kind: 'unknown' }
          if (opened.size !== file.size_bytes) {
            await opened.handle.close()
            return { kind: 'unknown' }
          }
          try {
            const bytes = await readMediaFile(opened, MAX_DESKTOP_SEARCH_IMAGE_BYTES, signal)
            image = { ...imageParams({ ...input, attachmentId: '' }), image_digest: createHash('sha256').update(bytes).digest('hex') }
          } catch { return { kind: 'unknown' } }
        }
        return remotePaidSearch('agent.search.image_search', {
          operation_id: paidSearchOperation(identity, identity.roundId, call.id), ...image, reconcile_only: true,
        }, signal)
      },
    }, { text, allowPath: !!files || !!recoverySignal })
    return { deepResearch, imageSearch }
  }
}
