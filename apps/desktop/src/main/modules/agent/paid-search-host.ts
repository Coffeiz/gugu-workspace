import { bindRemoteSession } from '@gugu/auth/client'
import { createRemoteAgentDeepResearchClient, createRemoteAgentSearchAvailabilityClient, createRemoteAgentImageSearchClient, RemoteAgentSearchError } from '@gugu/agent/search-client'
import { desktopDeepResearchInput, desktopImageSearchHostInput } from '@gugu/agent/search-contracts'
import type { createRemoteSessionStore } from '../auth/store.js'
import { DesktopError } from '../../core-host.js'

export function createDesktopPaidSearchHost(
  sessions: ReturnType<typeof createRemoteSessionStore>,
  request: typeof fetch,
  readImage: (id: string) => Promise<{ data: Uint8Array }>,
  local?: ReturnType<typeof import('./local-search/index.js').createLocalSearch>,
) {
  const remoteSearchAvailable = createRemoteAgentSearchAvailabilityClient(bindRemoteSession(request))
  const remoteDeepResearch = createRemoteAgentDeepResearchClient(bindRemoteSession(request))
  const remoteImageSearch = createRemoteAgentImageSearchClient(bindRemoteSession(request))
  return async (method: string, params: Record<string, unknown>, signal: AbortSignal) => {
    if ((method === 'agent.search.deep_research.available' || method === 'agent.search.image_search.available')
      && Object.keys(params).length === 0) {
      const session = await sessions.read()
      if (!session && local)
        return local.available(method === 'agent.search.image_search.available' ? 'image_search' : 'deep_research').catch(() => false)
      return session ? remoteSearchAvailable(session,
        method === 'agent.search.deep_research.available' ? 'deep-research' : 'image-search', signal) : false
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
}
