import type { ByokCommand, ByokResult, ByokSummary } from '@gugu/core/byok/contracts'
import { createByokCredentialTestProbe } from '@gugu/core/byok/credential-probe'
import { localImageCredential, localResearchCredential } from '@gugu/agent/search-contracts'
import type { ProviderTransport } from '@gugu/model-gateway/providers'
import { createEncryptedDesktopStore, type createLocalDesktopEncryption } from '../../auth/store.js'
import { DesktopError } from '../../../core-host.js'

export type LocalSearchAbility = 'image_search' | 'deep_research'
export type Encryption = ReturnType<typeof createLocalDesktopEncryption>

function invalid(message: string): never { throw new DesktopError('invalid_request', message) }

export function createSearchCredentials(directory: string, encryption: Encryption, transport: () => ProviderTransport) {
  // 图片沿用旧文件名和编号。文件名参与加密认证，不移动或重写旧数据。
  const stores = {
    image_search: createEncryptedDesktopStore(directory, 'image-search.enc', encryption, value => localImageCredential.parse(value), { onUnreadable: 'throw' }),
    deep_research: createEncryptedDesktopStore(directory, 'deep-research.enc', encryption, value => localResearchCredential.parse(value), { onUnreadable: 'throw' }),
  }
  const probe = createByokCredentialTestProbe({}, { createTransport: transport, includeUpstreamDetail: false })
  function summary(capability: LocalSearchAbility, provider: string): ByokSummary {
    return { id: capability === 'image_search' ? 1 : 2, provider, capability, enabled: true, has_value: true, model: '', base_url: '', api_format: '' }
  }
  async function configure(command: ByokCommand): Promise<ByokResult> {
    if (command.action === 'list') {
      const items: ByokSummary[] = []
      for (const capability of ['deep_research', 'image_search'] as const) {
        const row = await stores[capability].read()
        if (row) items.push(summary(capability, row.provider))
      }
      return { enabled: true, status: 'ready', items }
    }
    if (command.action === 'bind' || command.action === 'models-preview') return invalid('本机搜索不支持该操作')
    const capability = 'id' in command ? command.id === 1 ? 'image_search' : command.id === 2 ? 'deep_research' : null
      : command.input.capability
    if (capability !== 'image_search' && capability !== 'deep_research') return invalid('本机搜索能力无效')
    const store = stores[capability]
    const previous = await store.read()
    if ('id' in command && !previous) return invalid('请刷新本机搜索配置')
    if (command.action === 'delete') { await store.clear(); return null }
    const input = command.action === 'test' ? undefined : command.input
    const provider = input?.provider ?? previous?.provider
    const key = input?.value?.trim() || (provider === previous?.provider ? previous?.key : undefined)
    const schema = capability === 'image_search' ? localImageCredential : localResearchCredential
    const parsed = schema.safeParse({ provider, key })
    if (!parsed.success || !key || !/^[\x21-\x7e]+$/.test(key)) return invalid('请填写对应服务的有效密钥')
    if (command.action === 'test' || command.action === 'test-preview') {
      const result = await probe({ provider: parsed.data.provider, capability, apiKey: key, model: '', apiFormat: '', baseUrl: '' })
      return { ok: result.ok, ...('message' in result ? { message: result.message } : {}) }
    }
    if (capability === 'image_search') await stores.image_search.write(localImageCredential.parse(parsed.data))
    else await stores.deep_research.write(localResearchCredential.parse(parsed.data))
    return summary(capability, parsed.data.provider)
  }
  let queue = Promise.resolve()
  return { stores, configure(command: ByokCommand) {
    if (command.action === 'test' || command.action === 'test-preview') return queue.then(() => configure(command))
    const result = queue.then(() => configure(command))
    queue = result.then(() => {}, () => {})
    return result
  } }
}
