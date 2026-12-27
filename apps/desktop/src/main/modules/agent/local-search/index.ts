import { createHash } from 'node:crypto'
import type { DesktopDeepResearchInput, DesktopImageSearchInput } from '@gugu/agent/search-contracts'
import { deepResearchProbe, imageSearchError, searchImages, type ProviderTransport } from '@gugu/model-gateway/providers'
import { readPublicSearchImage, validateImageSize } from '@gugu/model-gateway/providers/image-search/input'
import { createSearchCredentials, type Encryption, type LocalSearchAbility } from './credentials.js'
import { createSearchExecution, digest, failure } from './execution.js'

export function createLocalSearch(directory: string, encryption: Encryption,
  transportFactory: () => ProviderTransport, decodable?: (bytes: Buffer) => boolean) {
  const { stores, configure } = createSearchCredentials(directory, encryption, transportFactory)
  const runImage = createSearchExecution(directory, encryption, 'image-search', transportFactory)
  const runResearch = createSearchExecution(directory, encryption, 'deep-research', transportFactory)

  function research(input: DesktopDeepResearchInput, signal: AbortSignal) {
    const { query, max_results: count = 5, depth = 'basic' } = input
    return runResearch(input, digest([query, count, depth]), signal, async transport => {
      const config = await stores.deep_research.read()
      if (!config) return failure('请先配置本机深度研究')
      signal.throwIfAborted()
      const value = await deepResearchProbe(config.provider, config.key, query, count, depth, { transport, digest }, signal)
      return Object.hasOwn(value, 'error') ? failure('深度研究失败，请检查密钥、额度和服务状态')
        : { kind: 'completed', successful: true, mutated: true, value }
    })
  }

  function image(input: DesktopImageSearchInput, signal: AbortSignal) {
    const bytes = 'image_base64' in input ? Buffer.from(input.image_base64, 'base64') : undefined
    const source = bytes ? createHash('sha256').update(bytes).digest('hex') : 'image_digest' in input ? input.image_digest
      : 'image_url' in input ? digest(input.image_url) : null
    return runImage(input, digest([source, input.query, input.region, input.max_results]), signal, async transport => {
      const config = await stores.image_search.read()
      if (!config) return failure('请先配置本机图片搜索')
      if ('expected_provider' in input && input.expected_provider && config.provider !== input.expected_provider)
        return failure('图片搜索服务已变更，请重新发起搜索')
      signal.throwIfAborted()
      const remote = 'image_url' in input ? await readPublicSearchImage(transport, input.image_url, signal) : undefined
      if (remote && 'error' in remote) return failure(remote.error)
      const image = bytes ?? remote?.bytes
      if (image) {
        const error = validateImageSize(image, config.provider === 'deepseek')
        if (error || (decodable && !decodable(image))) return failure(error ?? '图片内容无法解析')
      }
      signal.throwIfAborted()
      const value = await searchImages(config.provider, config.key, { image, query: input.query, region: input.region,
        count: input.max_results ?? 15 }, { transport, digest }, signal, 30_000, true)
      return value.error_code ? failure(imageSearchError(String(value.error_code)).error)
        : { kind: 'completed', successful: true, mutated: true, value }
    })
  }
  return { configure, image, research,
    async available(capability: LocalSearchAbility) {
      const row = await stores[capability].read()
      return row?.provider === 'deepseek' ? 'multimodal' : !!row
    },
  }
}
