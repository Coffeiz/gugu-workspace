import { expect, it, vi } from 'vitest'
import { shareDesktopProxyRequests } from '../../src/runtime/desktop-proxy-requests.js'
import { desktopHostTimeoutMs, createDesktopHostRpcDispatcher, isAllowedDesktopAgentHostRequest } from '../../src/runtime/desktop-host-method-policy.js'

it('仅放行桌面 Agent 明确声明的宿主请求', () => {
  for (const method of [
    'agent.email.accounts',
    'agent.email.attachments',
    'agent.email.send',
    'agent.tools.policy',
    'agent.media.imageGeneration',
    'agent.media.generateCloudImage',
    'agent.media.transcribe',
    'agent.files.resolveDroppedReference',
    'agent.files.saveAttachment',
    'agent.files.recordSkillHistory',
    'agent.files.acquireSkillLock',
    'agent.files.releaseSkillLock',
    'agent.im.sendAttachment',
    'agent.im.sendLinks',
    'agent.files.workspaceRoot',
  ]) expect(isAllowedDesktopAgentHostRequest(method)).toBe(true)

  for (const method of ['agent.email.delete', 'agent.email.send.raw', 'agent.sessions.delete', 'agent.files.recordSkillHistory.raw', 'agent.files', 'agent.media.imageGeneration.raw', 'agent.media.generateCloudImage.raw'])
    expect(isAllowedDesktopAgentHostRequest(method)).toBe(false)
})

it('宿主按同一份契约分发，Core 直连能力仍不会开放给 Worker', async () => {
  const workerHandler = vi.fn(() => '生图配置')
  const coreHandler = vi.fn(() => true)
  const dispatch = createDesktopHostRpcDispatcher({
    'agent.media.imageGeneration': workerHandler,
    'agent.memory.compaction.delegated': coreHandler,
  }, () => { throw new Error('未注册的 RPC') })
  const signal = new AbortController().signal
  const params = {}
  const workerMethod = 'agent.media.imageGeneration'
  const coreMethod = 'agent.memory.compaction.delegated'

  expect(isAllowedDesktopAgentHostRequest(workerMethod)).toBe(true)
  await expect(dispatch({ method: workerMethod, params, signal })).resolves.toBe('生图配置')
  expect(workerHandler).toHaveBeenCalledWith(params, signal, workerMethod)
  expect(isAllowedDesktopAgentHostRequest(coreMethod)).toBe(false)
  await expect(dispatch({ method: coreMethod, params, signal })).resolves.toBe(true)

  for (const method of ['agent.media.imageGeneration.raw', 'constructor', '__proto__']) {
    expect(isAllowedDesktopAgentHostRequest(method)).toBe(false)
    await expect(dispatch({ method, params, signal })).rejects.toThrow('未注册的 RPC')
  }
  await expect(dispatch({ method: 'agent.media.generateCloudImage', params, signal })).rejects.toThrow('未注册的 RPC')
})

it('浏览器预览绑定未声明的方法时立即失败', () => {
  const handlers = {
    'agent.tools.policy': () => ({}),
    'agent.media.imageGeneration.raw': () => null,
  }
  expect(() => createDesktopHostRpcDispatcher(handlers, () => { throw new Error() }))
    .toThrow('桌面宿主绑定了未声明的 RPC 方法')
})

it('外部发送与创建共用原生连接预算，短查询不延长', () => {
  const timeout = (name: string) => desktopHostTimeoutMs('agent.external.sessions', { name, args: { action: 'create' } })
  expect(timeout('agent_send')).toBe(120_000)
  expect(timeout('agent_send')).toBe(timeout('session_control'))
  expect(timeout('receipt')).toBe(15_000)
  expect(timeout('list')).toBe(15_000)
})

it('同源代理查询只合并在途请求，单个取消不影响其他会话，后续重新读取系统代理', async () => {
  const host = vi.fn(async (_method: string, _params: unknown, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    return null
  })
  const request = shareDesktopProxyRequests(host)
  const first = new AbortController()
  const params = { origin: 'https://model.example' }
  const cancelled = request('network.resolveProxy', params, first.signal)
  const other = request('network.resolveProxy', params, new AbortController().signal)
  first.abort()
  expect(host).toHaveBeenCalledTimes(1)
  expect(host.mock.calls[0]![2]!.aborted).toBe(false)
  await expect(cancelled).rejects.toMatchObject({ code: 'cancelled' })
  await expect(other).resolves.toBeNull()
  await Promise.all([request('network.resolveProxy', params),
    request('network.resolveProxy', { origin: 'https://other.example' }),
    request('agent.tools.policy', params), request('agent.tools.policy', params)])
  expect(host).toHaveBeenCalledTimes(5)
})

it('最后一个会话取消时中止宿主请求，旧请求失败不清除新一轮查询', async () => {
  const host = vi.fn((_method: string, _params: unknown, signal?: AbortSignal) =>
    new Promise<null>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason))))
  const request = shareDesktopProxyRequests(host)
  const query = (controller: AbortController) =>
    request('network.resolveProxy', { origin: 'https://model.example' }, controller.signal)
  const first = new AbortController()
  const next = new AbortController()
  const old = query(first)
  first.abort()
  const current = query(next)
  await expect(old).rejects.toMatchObject({ code: 'cancelled' })
  expect(host.mock.calls[0]![2]!.aborted).toBe(true)
  const joined = query(next)
  expect(host).toHaveBeenCalledTimes(2)
  next.abort()
  await Promise.all([current, joined].map(p => expect(p).rejects.toMatchObject({ code: 'cancelled' })))
})
