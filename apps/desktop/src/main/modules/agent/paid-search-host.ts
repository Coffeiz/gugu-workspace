import { setTimeout as delay } from 'node:timers/promises'
import type { RemoteSession } from '@gugu/auth/contracts'
import { bindRemoteSession } from '@gugu/auth/client'
import { createRemoteAgentDeepResearchClient, createRemoteAgentSearchAvailabilityProbe, type RemoteSearchCapability, type SearchAvailability, createRemoteAgentImageSearchClient, RemoteAgentSearchError } from '@gugu/agent/search-client'
import { desktopDeepResearchInput, desktopImageSearchHostInput } from '@gugu/agent/search-contracts'
import type { createRemoteSessionStore } from '../auth/store.js'
import { DesktopError } from '../../core-host.js'

export function createDesktopPaidSearchHost(
  sessions: Pick<ReturnType<typeof createRemoteSessionStore>, 'read' | 'onChange'>,
  request: typeof fetch,
  readImage: (id: string) => Promise<{ data: Uint8Array }>,
  local?: ReturnType<typeof import('./local-search/index.js').createLocalSearch>,
  now = Date.now,
) {
  const probe = createRemoteAgentSearchAvailabilityProbe(bindRemoteSession(request))
  const capabilities = ['deep-research', 'image-search'] as const
  type Entry = {
    snapshot?: { value: SearchAvailability; at: number }
    retryAt: number
    pending?: Promise<void>
  }
  const entries = new Map<RemoteSearchCapability, Entry>()
  let accountKey: string | undefined
  let scope = new AbortController()
  let closed = false

  function invalidate() {
    scope.abort()
    scope = new AbortController()
    accountKey = undefined
    entries.clear()
  }

  function refresh(session: RemoteSession, capability: RemoteSearchCapability): Entry {
    const key = JSON.stringify([session.provider, session.origin, session.accountId])
    if (key !== accountKey) {
      if (accountKey !== undefined) invalidate()
      accountKey = key
    }
    let entry = entries.get(capability)
    if (!entry) {
      entry = { retryAt: 0 }
      entries.set(capability, entry)
    }
    const current = entry
    if (!current.pending && now() >= current.retryAt) {
      const { signal } = scope
      current.pending = probe(session, capability, signal).then(result => {
        if (signal.aborted) return
        const timestamp = now()
        current.retryAt = timestamp + (result.status === 'known' ? 60_000 : 10_000)
        if (result.status === 'known') current.snapshot = { value: result.value, at: timestamp }
      }).catch(() => {
        // 账号切换会主动取消旧请求。其他拒绝按瞬态故障重试。
        if (!signal.aborted) current.retryAt = now() + 10_000
      }).finally(() => { current.pending = undefined })
    }
    return entry
  }

  async function prefetch() {
    const { signal } = scope
    const session = await sessions.read()
    if (closed || signal.aborted || !session) return
    await Promise.all(capabilities.map(capability => refresh(session, capability).pending))
  }

  function warm() { void prefetch().catch(() => {}) }
  const unsubscribe = sessions.onChange(() => {
    invalidate()
    if (!closed) warm()
  })
  const remoteDeepResearch = createRemoteAgentDeepResearchClient(bindRemoteSession(request))
  const remoteImageSearch = createRemoteAgentImageSearchClient(bindRemoteSession(request))
  const handle = async (method: string, params: Record<string, unknown>, signal: AbortSignal) => {
    if ((method === 'agent.search.deep_research.available' || method === 'agent.search.image_search.available')
      && Object.keys(params).length === 0) {
      const { signal: accountSignal } = scope
      const session = await sessions.read()
      signal.throwIfAborted()
      if (closed || accountSignal.aborted) return false
      const capability = method === 'agent.search.image_search.available' ? 'image-search' : 'deep-research'
      if (!session && local)
        return local.available(capability === 'image-search' ? 'image_search' : 'deep_research').catch(() => false)
      if (!session) return false
      const entry = refresh(session, capability)
      const discoverySignal = scope.signal
      const snapshot = () => entry.snapshot && now() - entry.snapshot.at < 300_000 ? entry.snapshot.value : undefined
      const cached = snapshot()
      if (cached !== undefined) return cached
      // 首次发现只给快速响应一个短窗口，慢请求继续刷新供后续 Run 使用。
      if (entry.pending) await Promise.race([entry.pending, delay(40, undefined, { signal })])
      signal.throwIfAborted()
      return discoverySignal.aborted ? false : snapshot() ?? false
    }
    if (method === 'agent.search.deep_research') {
      const parsed = desktopDeepResearchInput.safeParse(params)
      if (!parsed.success) throw new DesktopError('invalid_request', '深度研究请求无效')
      const session = await sessions.read()
      if (!session && local) return local.research(parsed.data, signal)
      if (!session) throw new DesktopError('closed', '当前工作区未连接深度研究服务')
      try { return await remoteDeepResearch(session, parsed.data, signal) }
      catch (error) {
        signal.throwIfAborted()
        if (error instanceof RemoteAgentSearchError)
          throw new DesktopError('storage_error', error.message)
        throw new DesktopError('storage_error', '远程深度研究暂不可用，请稍后重试')
      }
    }
    if (method === 'agent.search.image_search') {
      const parsed = desktopImageSearchHostInput.safeParse(params)
      if (!parsed.success) throw new DesktopError('invalid_request', '图片搜索请求无效')
      const session = await sessions.read()
      if (!session && !local) throw new DesktopError('closed', '当前工作区未连接图片搜索服务')
      const execute = (data: import('@gugu/agent/search-contracts').DesktopImageSearchInput) =>
        session ? remoteImageSearch(session, data, signal) : local!.image(data, signal)
      try {
        if (!('attach_id' in parsed.data)) return await execute(parsed.data)
        const { attach_id, ...fields } = parsed.data
        const image = await readImage(attach_id)
        signal?.throwIfAborted()
        return await execute({ ...fields, image_base64: Buffer.from(image.data).toString('base64') })
      }
      catch (error) {
        signal.throwIfAborted()
        if (error instanceof DesktopError) throw error
        if (error instanceof RemoteAgentSearchError)
          throw new DesktopError(error.code, error.message)
        throw new DesktopError('storage_error', '远程图片搜索暂不可用，请稍后重试')
      }
    }
    throw new DesktopError('invalid_request', '专项搜索操作无效')
  }
  return Object.assign(handle, {
    warm,
    prefetch,
    close() {
      closed = true
      unsubscribe()
      invalidate()
    },
  })
}
