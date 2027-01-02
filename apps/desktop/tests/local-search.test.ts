import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createEncryptedDesktopStore, createLocalDesktopEncryption, createRemoteSessionStore } from '../src/main/modules/auth/store.js'
import { createLocalSearch } from '../src/main/modules/agent/local-search/index.js'
import { createDesktopPaidSearchHost } from '../src/main/modules/agent/paid-search-host.js'
import { initializeSqlite, openSqliteRuntime } from '@gugu/core/data'
import { bindDesktopPaidSearchTools } from '../src/main/modules/agent/tools/paid-search.js'
import type { ProviderHttpRequest } from '@gugu/model-gateway/providers'

it('未登录的桌面通过本机加密配置搜图，重启后核对和重放不再计费', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'image-search-'))
  const requests: ProviderHttpRequest[] = []
  const open = () => createLocalSearch(directory, createLocalDesktopEncryption(directory), () => ({
    async request(request) {
      requests.push(request)
      return { status: 200, headers: {}, async cancel() {},
        body: (async function* () { yield Buffer.from(JSON.stringify({ type: 'text_to_image', results: [] })) })() }
    },
  }))
  const sessions = createRemoteSessionStore(directory, createLocalDesktopEncryption(directory))
  const host = createDesktopPaidSearchHost(sessions,
    async () => { throw new Error('不应访问远端账号') }, async () => { throw new Error('不应读取附件') }, open())
  try {
    const local = open()
    expect(await local.available('image_search')).toBe(false)
    const key = 'synthetic-image-key'
    await local.configure({ action: 'create', input: { capability: 'image_search', provider: 'deepseek',
      value: key, model: '', api_format: '', base_url: '' } })
    expect((await readFile(join(directory, 'image-search.enc'))).includes(key)).toBe(false)
    expect(JSON.stringify(await local.configure({ action: 'list' }))).not.toContain(key)
    await expect(local.configure({ action: 'update', id: 1, input: { provider: 'qianfan' } })).rejects.toThrow()
    const signal = new AbortController().signal
    expect(await host('agent.search.image_search.available', {}, signal)).toBe('multimodal')
    await expect(host('agent.search.image_search', {
      operation_id: randomUUID(), expected_provider: 'qianfan', image_base64: 'YWJj',
    }, signal)).resolves.toMatchObject({ successful: false, value: { error: expect.stringContaining('服务已变更') } })
    expect(requests).toHaveLength(0)
    const input = { operation_id: randomUUID(), query: '海报' }
    const result = await host('agent.search.image_search', input, signal)
    expect(result).toMatchObject({ successful: true, value: { count: 0 } })
    expect(await open().image({ ...input, reconcile_only: true }, signal)).toMatchObject({ successful: true, mutated: false, value: { count: 0 } })
    expect(await open().image(input, signal)).toMatchObject({ successful: true, mutated: false, value: { count: 0 } })
    expect(await open().image({ ...input, query: '不同请求' }, signal)).toEqual({ kind: 'unknown' })
    expect(requests).toHaveLength(1)
    await local.configure({ action: 'delete', id: 1 })
    expect(await open().available('image_search')).toBe(false)
  } finally { host.close(); await rm(directory, { recursive: true, force: true }) }
})

it('路径搜图重启后凭原摘要核对，不重新读取文件或发送图片', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'search-recovery-'))
  const database = join(dir, 'core.db')
  const file = join(dir, 'image.png')
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvt0AAAAASUVORK5CYII=', 'base64')
  const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex')
  const requests: Record<string, unknown>[] = []
  const request = async (_method: string, params: Record<string, unknown>) => {
    requests.push(params)
    return { kind: 'unknown' }
  }
  const signal = new AbortController().signal
  const call = { name: 'image_search', id: 'file', input: { path: '/personal/image.png' } }
  try {
    await initializeSqlite(database)
    await writeFile(file, bytes)
    const { runtime, ownerId } = await openSqliteRuntime(database)
    const identity = { ownerId, sessionId: '1', runId: randomUUID() }
    const roundId = '1'
    try {
      const tools = bindDesktopPaidSearchTools(request, async () => null, digest, runtime)
      const { imageSearch } = tools(undefined, false, {
        open: async () => ({ handle: await open(file, 'r'), size: bytes.length }),
        automatic: async () => true, authorize: async () => true,
      })
      await imageSearch.execute(call.input, { identity, roundId, signal, resolution: null,
        async execute(): Promise<never> { throw new Error('不应调用命令') } }, call)
      expect(requests[0]).toMatchObject({ image_base64: bytes.toString('base64'), expected_provider: 'qianfan' })
    } finally { await runtime.close() }
    await rm(file)
    const reopened = await openSqliteRuntime(database)
    try {
      const recovery = bindDesktopPaidSearchTools(request, async () => null, digest, reopened.runtime)(signal)
      await recovery.imageSearch.reconcile!(call.input, { ...identity, roundId }, call)
      expect(requests).toHaveLength(2)
      expect(requests[1]).toEqual({ operation_id: requests[0]!.operation_id, reconcile_only: true,
        image_digest: createHash('sha256').update(bytes).digest('hex') })
    } finally { await reopened.runtime.close() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

const research = (provider: string, value = 'synthetic-research') => ({
  capability: 'deep_research' as const, provider, value, model: '', api_format: '', base_url: '',
})
const response = (data: unknown) => ({ status: 200, headers: {}, async cancel() {},
  body: (async function* () { yield Buffer.from(JSON.stringify(data)) })() })
const noAttachment = async (): Promise<never> => { throw new Error('研究无需读取附件') }

it.each(['you', 'tavily', 'baidu'])('本机 %s 通过桌面 IPC 保存、测试并执行研究，核对和重放不重复请求', async provider => {
  const { createRemoteAccountHandlers } = await import('../src/main/modules/auth/session.js')
  const { DESKTOP_CHANNELS } = await import('@gugu/core/desktop')
  const dir = await mkdtemp(join(tmpdir(), 'local-research-'))
  const requests: ProviderHttpRequest[] = []
  const sources = [{ title: '来源', url: 'https://example.invalid/a' }, { title: '更多' }]
  const create = () => createLocalSearch(dir, createLocalDesktopEncryption(dir), () => ({
    async request(req) {
      requests.push(req)
      return response({ output: { content: '摘要', sources }, results: sources, references: sources })
    },
  }))
  const sessions = createRemoteSessionStore(dir, createLocalDesktopEncryption(dir))
  const remote = vi.fn(async () => Response.json({ available: false }))
  const local = create()
  const byok = createRemoteAccountHandlers(sessions, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, local)[DESKTOP_CHANNELS.remoteByok]
  const host = createDesktopPaidSearchHost(sessions, remote, noAttachment, local)
  const signal = new AbortController().signal
  const method = 'agent.search.deep_research'
  const input = { operation_id: randomUUID(), query: '合成测试', depth: 'advanced' as const, max_results: 1 }
  try {
    expect(await host(method + '.available', {}, signal)).toBe(false)
    await expect(byok('local-search', { action: 'test-preview', input: research(provider) })).resolves.toMatchObject({ ok: true })
    expect(await host(method + '.available', {}, signal)).toBe(false)
    await expect(byok('local-search', { action: 'create', input: research(provider) })).resolves.toMatchObject({ id: 2, provider })
    await expect(byok('local-search', { action: 'test', id: 2 })).resolves.toMatchObject({ ok: true })
    expect(JSON.stringify(await byok('local-search', { action: 'list' }))).not.toContain('synthetic-research')
    expect((await readFile(join(dir, 'deep-research.enc'))).includes('synthetic-research')).toBe(false)
    expect(await host(method + '.available', {}, signal)).toBe(true)
    expect(await host('agent.search.image_search.available', {}, signal)).toBe(false)
    const result = await host(method, input, signal)
    expect(result).toMatchObject({ successful: true, mutated: true, value: { results: [sources[0]] } })
    const req = requests[2]!
    if (provider === 'you') expect(req.body).toEqual({ input: input.query, research_effort: 'deep' })
    if (provider === 'tavily') expect(req.body).toMatchObject({ query: input.query, max_results: 1, search_depth: 'advanced' })
    if (provider === 'baidu') expect(req.body).toMatchObject({ resource_type_filter: [{ top_k: 1 }] })
    const reopened = create()
    expect(await reopened.research({ ...input, reconcile_only: true }, signal)).toMatchObject({ successful: true, mutated: false })
    expect(await reopened.research({ ...input, query: '另一请求' }, signal)).toEqual({ kind: 'unknown' })
    expect(await reopened.research(input, signal)).toMatchObject({ successful: true, mutated: false })
    expect(requests).toHaveLength(3)
    expect(remote).not.toHaveBeenCalled()
    await sessions.write({ provider: 'self-hosted', origin: 'https://server.example.com',
      accountId: randomUUID(), token: 'synthetic-session-token' })
    await host.prefetch()
    await expect(byok('local-search', { action: 'delete', id: 2 })).rejects.toThrow()
    expect(await host(method + '.available', {}, signal)).toBe(false)
    expect(remote).toHaveBeenCalledTimes(2)
  } finally { host.close(); await rm(dir, { recursive: true, force: true }) }
})

it('本机两种搜索独立管理，换服务不借用旧密钥，删除研究保留图片配置', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'search-settings-'))
  try {
    const local = createLocalSearch(dir, createLocalDesktopEncryption(dir), () => ({
      async request() { return response({ error: 'synthetic-secret' }) },
    }))
    await local.configure({ action: 'create', input: { ...research('deepseek'), capability: 'image_search' } })
    await local.configure({ action: 'create', input: research('you') })
    await expect(local.configure({ action: 'update', id: 2, input: { provider: 'tavily' } })).rejects.toThrow()
    await expect(local.configure({ action: 'update', id: 1, input: { provider: 'you', value: 'synthetic' } })).rejects.toThrow()
    await local.configure({ action: 'update', id: 2, input: { provider: 'tavily', value: 'synthetic-new' } })
    expect(await local.configure({ action: 'list' })).toMatchObject({ items: [{ id: 2, provider: 'tavily' }, { id: 1, provider: 'deepseek' }] })
    const fail = await local.research({ operation_id: randomUUID(), query: '研究' }, new AbortController().signal)
    expect(fail).toMatchObject({ successful: false })
    expect(JSON.stringify(fail)).not.toContain('synthetic-secret')
    await local.configure({ action: 'delete', id: 2 })
    expect(await local.available('deep_research')).toBe(false)
    expect(await local.available('image_search')).toBe('multimodal')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

it('研究取消后只核对原操作，并发重放和未知操作都不重新外呼', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'search-cancel-'))
  const controller = new AbortController()
  const ready = Promise.withResolvers<void>()
  const request = vi.fn(async (_req: ProviderHttpRequest, signal: AbortSignal) => {
    ready.resolve()
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    signal.throwIfAborted()
    return response({})
  })
  try {
    const local = createLocalSearch(dir, createLocalDesktopEncryption(dir), () => ({ request }))
    await local.configure({ action: 'create', input: research('you') })
    const input = { operation_id: randomUUID(), query: '合成研究' }
    const signal = new AbortController().signal
    expect(await local.research({ ...input, reconcile_only: true }, signal)).toEqual({ kind: 'unknown' })
    const pending = local.research(input, controller.signal)
    await ready.promise
    expect(await local.research(input, signal)).toEqual({ kind: 'unknown' })
    controller.abort()
    await expect(pending).rejects.toThrow()
    expect(await local.research(input, signal)).toEqual({ kind: 'unknown' })
    expect(request).toHaveBeenCalledOnce()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

it('兼容既有图片密钥和收据，同编号的研究操作独立执行且工作区互相隔离', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-search-upgrade-'))
  const operation_id = randomUUID()
  const query = '示例海报'
  const signal = new AbortController().signal
  const encryption = createLocalDesktopEncryption(dir)
  const request = vi.fn(async () => response({ output: { content: '摘要', sources: [] } }))
  try {
    const writeLegacy = (file: string, data: unknown) => createEncryptedDesktopStore(
      dir, file, encryption, value => value, { onUnreadable: 'throw' },
    ).write(data)
    await writeLegacy('image-search.enc', { provider: 'deepseek', key: 'synthetic-legacy' })
    await writeLegacy('image-search-receipts.enc', {
      [operation_id]: {
        fingerprint: createHash('sha256').update(JSON.stringify([null, query, null, null])).digest('hex'),
        outcome: { kind: 'completed', successful: true, mutated: true, value: { count: 0 } },
      },
    })
    const before = await readFile(join(dir, 'image-search.enc'))
    const local = createLocalSearch(dir, encryption, () => ({ request }))
    expect(await local.available('image_search')).toBe('multimodal')
    await local.configure({ action: 'create', input: research('you') })
    expect(await local.image({ operation_id, query }, signal)).toMatchObject({ mutated: false, value: { count: 0 } })
    expect(await local.research({ operation_id, query }, signal)).toMatchObject({ mutated: true, value: { answer: '摘要' } })
    expect(await readFile(join(dir, 'image-search.enc'))).toEqual(before)
    const otherDir = await mkdtemp(join(dir, 'other-'))
    const other = createLocalSearch(otherDir, createLocalDesktopEncryption(otherDir), () => ({ request }))
    expect(await other.configure({ action: 'list' })).toMatchObject({ items: [] })
    expect(await other.research({ operation_id, query, reconcile_only: true }, signal)).toEqual({ kind: 'unknown' })
    expect(request).toHaveBeenCalledOnce()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
