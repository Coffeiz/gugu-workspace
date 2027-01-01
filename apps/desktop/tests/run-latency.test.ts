import { createDesktopPaidSearchHost } from '../src/main/modules/agent/paid-search-host.js'
import type { RemoteSession } from '@gugu/auth/contracts'
import { createRemoteAgentSearchAvailabilityClient, createRemoteAgentSearchAvailabilityProbe } from '@gugu/agent/search-client'
import { createHash, randomUUID } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type ClientRequest, type ServerResponse } from 'node:http'
import { arch, availableParallelism, platform, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { initializeSqlite, openSqliteRuntime } from '@gugu/core/data'
import { createDesktopAgentSession } from '@gugu/core/host/sessions'
import { createDesktopAgentEventReader } from '@gugu/agent-host/desktop/agent-events'
import { createSqlAgentPendingQueue } from '@gugu/core/agent-sessions'
import { createDesktopAgentRuns } from '../.tools/agent/runtime.mjs'
import { closeHttpServer } from './support/http-server.js'

const now = () => performance.now()
const message = '请查询当前时间。'
const fixed = Buffer.from(JSON.stringify({ model: 'synthetic', stream: true, messages: [{ role: 'user', content: message }] }))
type Timing = { sent: number; first: number; last: number; headers: number; reused: boolean }
type Row = Record<string, number>

function prefix(a: Buffer, b: Buffer) {
  let i = 0
  while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++
  return i
}

// 桩只看固定输入，流中的调用编号由外层按轮次分配，避免重复投递。
async function answer(input: Buffer, response: ServerResponse, round: number, beforeEnd: () => Promise<void>) {
  if (!input.equals(fixed)) throw new Error('桩输入不一致')
  const send = (delta: object, finish_reason: string | null = null) =>
    response.write('data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n')
  response.setHeader('content-type', 'text/event-stream')
  await delay(12)
  send({ content: '正在' })
  await delay(20)
  if (round === 2) await beforeEnd()
  send({ content: '查询。' })
  if (round !== 4) send({ tool_calls: [{ index: 0, id: 'time-' + round, type: 'function',
    function: { name: 'call_tool', arguments: JSON.stringify({ tool_name: 'get_current_time', arguments: {} }) } }] })
  send({}, round === 4 ? 'stop' : 'tool_calls')
  response.end('data: [DONE]\n\n')
}

function summarize(rows: Row[]) {
  return Object.fromEntries(Object.keys(rows[0]!).map(key => {
    const values = rows.map(r => r[key]!).sort((a,b) => a-b)
    if (!values.every(Number.isFinite)) throw new Error(`计时不完整：${key}`)
    const mid = Math.floor(values.length / 2)
    return [key, { median: (values[mid]! + values[values.length - 1 - mid]!) / 2,
      p90: values[Math.ceil(values.length * 0.9) - 1] }]
  }))
}

it.runIf(process.env.GUGU_RUN_LATENCY === '1')('隔离测量桌面新运行与轮间引导', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'run-latency-'))
  const path = join(dir, 'core.db')
  await initializeSqlite(path)
  const { runtime, ownerId } = await openSqliteRuntime(path)
  const queue = createSqlAgentPendingQueue(runtime.db, 'sqlite', {})
  const read = createDesktopAgentEventReader(runtime.db, path, ownerId)
  const clients = new Map<number, Timing>()
  const seen = new WeakSet<object>()
  const events = channel('http.client.request.start')
  let times: Timing[] = [], bodies: Buffer[] = []
  let steer = async () => {}
  let failure: unknown
  const parallelTimes = new Map<string, Timing>()
  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const raw = Buffer.concat(chunks)
      const body = JSON.parse(raw.toString())
      if (!body.stream) {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ choices: [{ message: { content: '测试' }, finish_reason: 'stop' }] }))
        return
      }
      const timing = clients.get(req.socket.remotePort!)
      if (!timing) throw new Error('未捕获请求')
      timing.reused = seen.has(req.socket)
      seen.add(req.socket)
      const lastUser = body.messages.findLast((message: { role: string }) => message.role === 'user')
      const parallelKey = /合成并发样本[0-9]+-[01]/u.exec(JSON.stringify(lastUser) ?? '')?.[0]
      if (req.url?.startsWith('/parallel/')) {
        if (parallelKey && !parallelTimes.has(parallelKey)) parallelTimes.set(parallelKey, timing)
        res.setHeader('content-type', 'text/event-stream')
        await delay(12)
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '合成并发回复' }, finish_reason: null }] }) + '\n\n')
        await delay(20)
        res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: '查询。' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n')
        return
      }
      times.push(timing)
      const round = bodies.push(raw)
      if (round > 4) throw new Error('轮次超出预期')
      const user = body.messages.findLast((m: { role: string }) => m.role === 'user')
      if ((round === 1 || round === 3) && !JSON.stringify(user).includes(message))
        throw new Error('当前用户输入不一致')
      const normalized = Buffer.from(JSON.stringify({ model: body.model, stream: body.stream,
        messages: [{ role: 'user', content: message }] }))
      await answer(normalized, res, round, steer)
    } catch (error) {
      failure = error
      if (res.headersSent) res.destroy()
      else res.writeHead(400).end()
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('桩未启动')
  function observe(value: unknown) {
    const { request } = value as { request: ClientRequest }
    const t: Timing = { sent: NaN, first: NaN, last: NaN, headers: NaN, reused: false }
    request.once('finish', () => {
      if (request.socket?.remotePort !== addressPort) return
      t.sent = now()
      clients.set(request.socket.localPort!, t)
    })
    request.once('response', res => {
      if (!Number.isFinite(t.sent)) return
      t.headers = now()
      res.on('data', (chunk: Buffer) => {
        if (!Number.isFinite(t.first)) t.first = now()
        if (chunk.includes('查询。')) t.last = now()
      })
    })
  }
  const addressPort = address.port
  events.subscribe(observe)
  let notified = 0
  let injectedDelay = 0, checkStart = 0, checkEnd = 0, checks = 0
  const optimized = process.env.GUGU_RUN_LATENCY_OPTIMIZED === '1'
  const account: RemoteSession = {
    provider: 'self-hosted', origin: 'https://search.example.test', accountId: randomUUID(), token: 'synthetic-session-token',
  }
  let clock = 0
  let networkFailure = false
  let cachedHost: ReturnType<typeof createDesktopPaidSearchHost> | undefined
  const fetchCapability: typeof fetch = async (_, init) => {
    checks++
    checkStart ||= now()
    if (networkFailure) throw new TypeError('合成网络错误')
    if (injectedDelay) await delay(injectedDelay, undefined, { signal: init.signal ?? undefined })
    checkEnd = now()
    return Response.json({ available: false })
  }
  const availability = createRemoteAgentSearchAvailabilityClient(() => fetchCapability)
  const contextTimings = new Map<string, number>()
  const runs = createDesktopAgentRuns(runtime, path, ownerId, () => { notified ||= now() }, async (method: string, params: Record<string, unknown>, signal = new AbortController().signal) => {
    if (method === 'agent.external.sessions') return ['gugu']
    if (method === 'agent.tools.policy') return { disabledTools: [] }
    if (method === 'agent.log.append') return null
    if (method === 'agent.im.snapshot') return { feishu: false, qq: false, wechat: false, telegram: false }
    if (method === 'agent.im.authorizeGroupTool') return false
    if (method === 'agent.files.overview') return { total: 0, folders: [], files: [], partial: false }
    if (method === 'agent.media.imageGeneration') return null
    if (method === 'agent.email.accounts') return []
    if (method === 'agent.files.workspaceInstructions') return ''
    if (cachedHost && method.startsWith('agent.search.')) return cachedHost(method, params, signal)
    if (method === 'agent.search.deep_research.available') return availability(null, 'deep-research')
    if (method === 'agent.search.image_search.available') return availability(null, 'image-search')
    throw new Error('未预期的宿主请求')
  }, undefined, {
    record(event: { identity: { runId: string }; name: string; durationMs?: number }) {
      if (event.name === 'Agent context preparation breakdown' && event.durationMs !== undefined)
        contextTimings.set(event.identity.runId, event.durationMs)
    },
  })
  const rows: Row[] = []
  const requestShapes: Array<{ scenario: number; tools: string; system: string }> = []
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex')
  let previous: Buffer | undefined
  try {
    const session = await runtime.db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '合成测量'))
    const delays = optimized ? [0, ...Array.from({ length: 60 }, (_, i) => [0, 2000, 5000, -1, -2, -3][i % 6]!)] :
      Array.from({ length: 21 }, (_, i) => i % 2 ? 2000 : 0)
    for (const [i, latency] of delays.entries()) {
      cachedHost?.close()
      injectedDelay = 0
      networkFailure = false
      if (optimized) {
        cachedHost = createDesktopPaidSearchHost({ read: async () => account, onChange: () => () => {} },
          fetchCapability, async () => { throw new Error('基准不读取附件') }, undefined, () => clock)
        if (i > 0 && latency !== -2) {
          await cachedHost.prefetch()
          if (latency !== -3) clock += 60_001
        }
      }
      injectedDelay = latency === -2 ? 5000 : Math.max(0, latency)
      networkFailure = latency === -1
      checks = checkStart = checkEnd = 0
      times = []
      bodies = []
      notified = 0
      let injected = 0, accepted = 0
      steer = async () => {
        const key = i + 1
        const id = 'session-' + session.id
        injected = now()
        await queue.patch(ownerId, id, session.id, [{ key, text: message, references: [], attachments: [] }], [])
        if (!await queue.steer(ownerId, session.id, id, key, run)) throw new Error('引导失败')
        accepted = now()
      }
      // 第一、三轮是配对样本，第二轮末尾投放引导，第四轮完成收尾。
      const start = now()
      const { run_id: run } = await runs.start(session.id, message, randomUUID(), {
        provider: 'local', api_format: 'openai', base_url: 'http://127.0.0.1:' + address.port + '/v1',
        api_key: '', model: 'synthetic', context_tokens: 256000, max_tokens: 512, web_search_enabled: false,
      }, undefined, true)
      const ack = now()
      // 测量期间不轮询数据库，第四次请求发出后再等待终态。
      while (times.length < 4 || ['preparing', 'running'].includes((await read(session.id, run, 0, true)).status)) {
        if (failure) throw failure
        if (now() - start > 8000) throw new Error('运行超时')
        await delay(20)
      }
      if (failure) throw failure
      const page = await read(session.id, run, 0)
      expect(page.status).toBe('completed')
      expect(page.events.filter(e => e.type === 'round_start' && e.steered?.length)).toHaveLength(1)
      expect(page.events.filter(e => e.type === 'tool_done' && e.status === 'success')).toHaveLength(2)
      expect(times).toHaveLength(4)
      expect(checks).toBe(latency === -3 ? 0 : 2)
      if (!optimized) expect(checkEnd).toBeLessThan(ack)
      const row: Row = { scenario: latency, injectedDelay, checks, checkPendingAtEnd: Number(checks > 0 && !checkEnd && !networkFailure), checkWall: checkEnd ? checkEnd-checkStart : 0, ack: ack-start, notify: notified-start, queue: accepted-injected,
        boundary: times[2]!.sent-times[1]!.last, withinPrefix: prefix(bodies[0]!, bodies[2]!),
        acrossPrefix: previous ? prefix(previous, bodies[0]!) : 0 }
      const firstRequest = JSON.parse(bodies[0]!.toString()) as {
        tools?: unknown
        messages?: Array<{ role: string }>
      }
      requestShapes.push({ scenario: latency, tools: hash(firstRequest.tools),
        system: hash(firstRequest.messages?.filter(message => message.role === 'system')) })
      previous = bodies[2]!
      for (const index of [0,2]) {
        const t = times[index]!
        const origin = index ? injected : start
        const label = index ? 'steer' : 'new'
        expect(t.first).toBeGreaterThan(t.sent)
        expect(t.last).toBeGreaterThan(t.first)
        expect(times[index+1]!.sent).toBeGreaterThan(t.last)
        Object.assign(row, {
          [label+'Send']: t.sent-origin, [label+'Headers']: t.headers-t.sent, [label+'Chunk']: t.first-t.sent,
          [label+'Generate']: t.last-t.first, [label+'Total']: t.first-origin,
          [label+'Tool']: times[index+1]!.sent-t.last, [label+'Reuse']: Number(t.reused),
          [label+'Bytes']: bodies[index]!.length,
        })
      }
      row.toolReuse = Number(times[1]!.reused) + Number(times[3]!.reused)
      row.afterAck = times[0]!.sent-ack
      if (contextTimings.has(run)) row.contextMs = contextTimings.get(run)!
      if (!optimized) row.residual = row.newSend! - row.checkWall!
      row.delta = row.newSend! - row.steerSend!
      rows.push(row)
    }
    const parallelRows: Row[] = []
    if (optimized) {
      injectedDelay = 0
      await cachedHost!.prefetch()
      for (let batch = 0; batch < 10; batch++) {
        const sessions = await runtime.db.transaction().execute(async tx => [
          await createDesktopAgentSession(tx, ownerId, '合成并发甲'),
          await createDesktopAgentSession(tx, ownerId, '合成并发乙'),
        ])
        await Promise.all(sessions.map(async ({ id }, index) => {
          const key = `合成并发样本${batch}-${index}`
          const start = now()
          const { run_id: run } = await runs.start(id, key, randomUUID(), {
            provider: 'local', api_format: 'openai', base_url: 'http://127.0.0.1:' + address.port + '/parallel/v1',
            api_key: '', model: 'synthetic', context_tokens: 256000, max_tokens: 512, web_search_enabled: false,
          }, undefined, true)
          const ack = now()
          for (;;) {
            const page = await read(id, run, 0, true)
            if (page.status === 'completed') break
            if (['failed', 'unknown', 'cancelled', 'startup_failed'].includes(page.status))
              throw new Error(`并发运行终态 ${page.status}，请求数 ${parallelTimes.size}，事件 ${(await read(id, run, 0)).events.map(event => event.type + ('code' in event ? ':' + event.code : '')).join(',')}`)
            if (failure) throw failure
            if (now() - start > 8000) throw new Error('并发运行未完成')
            await delay(20)
          }
          const t = parallelTimes.get(key)!
          parallelRows.push({ batch, index, ack: ack - start, newSend: t.sent - start,
            afterAck: t.sent - ack, newChunk: t.first - t.sent, newTotal: t.first - start,
            newGenerate: t.last - t.first, newReuse: Number(t.reused) })
        }))
      }
    }
    const summary = { fast: summarize(rows.slice(1).filter(r => r.scenario === 0)),
      slow: summarize(rows.filter(r => r.injectedDelay === 2000)),
      ...(optimized ? { fiveSeconds: summarize(rows.filter(r => r.scenario === 5000)),
        coldSlow: summarize(rows.filter(r => r.scenario === -2)), hot: summarize(rows.filter(r => r.scenario === -3)), networkFailure: summarize(rows.filter(r => r.scenario === -1)) } : {}) }
    const timeoutProbe = createRemoteAgentSearchAvailabilityProbe(() => async (_, init) => {
      await delay(6000, undefined, { signal: init.signal ?? undefined })
      throw new Error('未在查询期限内取消')
    })
    const deadlineRows = optimized ? await Promise.all(Array.from({ length: 10 }, async () => {
      const start = now()
      const result = await timeoutProbe(account, 'image-search')
      expect(result.status).toBe('timeout')
      return { durationMs: now() - start }
    })) : []
    const report = { environment: { platform: platform(), arch: arch(), parallelism: availableParallelism(), node: process.version },
      cold: rows[0], warm: rows.slice(1), summary,
      deadline: deadlineRows, ...(deadlineRows.length ? { deadlineSummary: summarize(deadlineRows) } : {}),
      parallel: parallelRows, ...(parallelRows.length ? { parallelSummary: summarize(parallelRows) } : {}),
      requestShapes, distinctToolSchemas: new Set(requestShapes.map(row => row.tools)).size,
      distinctSystemMessages: new Set(requestShapes.map(row => row.system)).size }
    if (optimized) expect(report.distinctToolSchemas).toBe(1)
    await writeFile(process.env.GUGU_RUN_LATENCY_REPORT ?? new URL(optimized ? '../../../docs/devlog/2026-12-28-run-latency-optimized.json'
      : '../../../docs/devlog/2026-12-28-run-latency-baseline-repeat.json', import.meta.url), JSON.stringify(report,
      (_, v) => typeof v === 'number' ? Number(v.toFixed(3)) : v, 2) + '\n')
  } finally {
    cachedHost?.close()
    events.unsubscribe(observe)
    await runs.close()
    await closeHttpServer(server)
    await runtime.close()
    await rm(dir, { recursive: true, force: true })
  }
})

it('按账号和能力合并发现请求，瞬态错误保留快照，执行仍实时检查权限', async () => {
  const account: RemoteSession = {
    provider: 'self-hosted', origin: 'https://search.example.test', accountId: randomUUID(), token: 'synthetic-session-token',
  }
  let session: RemoteSession | null = account
  let listener: (session: RemoteSession | null) => void = () => {}
  let now = 0
  let failed = false
  let authorized = true
  const pending: Array<(response: Response) => void> = []
  const requests: Array<{ method: string; signal: AbortSignal | null | undefined }> = []
  const host = createDesktopPaidSearchHost({
    read: async () => session,
    onChange: notify => { listener = notify; return () => {} },
  }, async (_, init) => {
    const method = init?.method ?? 'GET'
    requests.push({ method, signal: init?.signal })
    if (method === 'POST') return authorized
      ? Response.json({ kind: 'completed', successful: true, mutated: false, value: { answer: '合成结果' } })
      : new Response(null, { status: 403 })
    if (failed) throw new TypeError('合成网络错误')
    return new Promise<Response>(resolve => { pending.push(resolve) })
  }, async () => { throw new Error('测试不读取附件') }, undefined, () => now)
  const research = () => host('agent.search.deep_research.available', {}, AbortSignal.timeout(1000))
  const image = () => host('agent.search.image_search.available', {}, AbortSignal.timeout(1000))
  try {
    const first = Promise.all([research(), research(), image()])
    await Promise.resolve()
    expect(requests).toHaveLength(2)
    for (const resolve of pending.splice(0)) resolve(Response.json({ available: true, text: true }))
    await expect(first).resolves.toEqual([true, true, 'multimodal'])
    failed = true
    now += 60_001
    await expect(research()).resolves.toBe(true)
    await expect(research()).resolves.toBe(true)
    expect(requests.filter(r => r.method === 'GET')).toHaveLength(3)
    const execute = () => host('agent.search.deep_research', {
      operation_id: randomUUID(), query: '合成查询', max_results: 3,
    }, AbortSignal.timeout(1000))
    await expect(execute()).resolves.toMatchObject({ kind: 'completed', successful: true })
    authorized = false
    await expect(research()).resolves.toBe(true)
    await expect(execute()).rejects.toThrow('服务器未开放')
    failed = false
    now += 60_001
    await expect(research()).resolves.toBe(true)
    const oldRefresh = pending.shift()!
    session = { ...account, origin: 'https://other.example.test', accountId: randomUUID() }
    listener(session)
    await Promise.resolve()
    expect(requests.filter(r => r.method === 'GET').at(-3)?.signal?.aborted).toBe(true)
    oldRefresh(Response.json({ available: true }))
    const newRead = research()
    for (const resolve of pending.splice(0)) resolve(Response.json({ available: false }))
    await expect(newRead).resolves.toBe(false)
    session = null
    listener(null)
    await expect(research()).resolves.toBe(false)
  } finally {
    host.close()
  }
})

it('搜索发现区分明确不可用、网络和服务端故障', async () => {
  const probe = createRemoteAgentSearchAvailabilityProbe<string>(scenario => async () => {
    if (scenario === 'network') throw new TypeError('合成网络错误')
    if (scenario === 'server') return new Response(null, { status: 503 })
    return Response.json({ available: false })
  })
  const cases = { unavailable: { status: 'known', value: false }, network: { status: 'network_error' },
    server: { status: 'server_error' } }
  for (const [scenario, expected] of Object.entries(cases))
    await expect(probe(scenario, 'image-search')).resolves.toEqual(expected)
})
