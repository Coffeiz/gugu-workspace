import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_WORKER_PROTOCOL_VERSION } from '../dist/protocol/index.js'
import { createAgentWorker, createDesktopAgentWorker } from '../dist/worker/index.js'

const now = () => '2026-12-27T00:00:00.000Z'

function makeHarness(options: { migrationReady?: boolean; currentGen?: number } = {}) {
  const seen = new Map<string, { input: string; generation: number }>()
  let runs = 0
  const worker = createAgentWorker({
    workerId: 'w-test-1',
    hostKind: 'desktop',
    capabilities: ['projects.slice'],
    authorize: async owner => owner !== 'untrusted', migrationReady: async () => options.migrationReady ?? true,
    lease: {
      currentGeneration: async () => options.currentGen ?? 2,
      async recordStart({ ownerId, runId, operationId, input, generation }) {
        const key = `${ownerId}:${runId}:${operationId}`
        const existing = seen.get(key)
        if (existing) {
          return existing.input === input
            ? { accepted: true, replayed: true }
            : { accepted: false, replayed: false, reason: 'conflict' }
        }
        seen.set(key, { input, generation })
        return { accepted: true, replayed: false }
      },
    },
    async executeRun({ ownerId, sessionId, runId, generation, text, signal, emit }) {
      runs++
      emit({ ownerId, sessionId, runId, generation, kind: 'run.delta', payload: { text: `echo:${text}` } })
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 10)
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
      })
    },
    now,
  })
  return { worker, getRuns: () => runs }
}

test('Worker 握手协商版本、拒绝未迁移启动及旧代次接管', async () => {
  const blocked = makeHarness({ migrationReady: false })
  const unready = await blocked.worker.handle({
    protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
    requestId: 'r1',
    type: 'worker.handshake',
    timestamp: now(),
    payload: { minProtocolVersion: 1, maxProtocolVersion: 1, hostKind: 'web-host', workerId: 'w1' },
  })
  assert.equal(unready.ok, false)
  assert.equal(unready.error?.code, 'storage_error')

  const h = makeHarness({ currentGen: 5 })
  const mismatch = await h.worker.handle({
    protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
    requestId: 'r2',
    type: 'worker.handshake',
    timestamp: now(),
    payload: { minProtocolVersion: 2, maxProtocolVersion: 3, hostKind: 'desktop', workerId: 'w-test-1' },
  })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.error?.code, 'version_mismatch')

  const okHandshake = await h.worker.handle({
    protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
    requestId: 'r3',
    type: 'worker.handshake',
    timestamp: now(),
    payload: { minProtocolVersion: 1, maxProtocolVersion: 1, hostKind: 'desktop', workerId: 'w-test-1' },
  })
  assert.equal(okHandshake.ok, true)
  assert.equal(h.worker.state, 'ready')

  // 旧代次（generation=3 < active=5）被拒绝
  const stale = await h.worker.handle({
    protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
    requestId: 'r4',
    ownerId: 'owner-a',
    sessionId: '1',
    runId: 'run-stale',
    type: 'run.start',
    timestamp: now(),
    payload: { generation: 3, input: 'hi', operationId: 'op-stale' },
  })
  assert.equal(stale.ok, false)
  assert.equal(stale.error?.code, 'stale_generation')
  assert.equal(h.getRuns(), 0)
})

test('Worker 支持幂等重放、事件序号续订、排空拒绝新任务', async () => {
  const h = makeHarness({ currentGen: 1 })
  await h.worker.handle({
    protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
    requestId: 'hs',
    type: 'worker.handshake',
    timestamp: now(),
    payload: { minProtocolVersion: 1, maxProtocolVersion: 1, hostKind: 'desktop', workerId: 'w-test-1' },
  })

  const start = {
    protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
    requestId: 's1',
    ownerId: 'owner-a',
    sessionId: '10',
    runId: 'run-1',
    type: 'run.start' as const,
    timestamp: now(),
    payload: { generation: 1, input: 'hello', operationId: 'op-1' },
  }
  const first = await h.worker.handle(start)
  assert.equal(first.ok, true)
  assert.equal((first.result as { replayed: boolean }).replayed, false)

  // 同 operationId 同参数重放不重复执行
  const replay = await h.worker.handle({ ...start, requestId: 's2' })
  assert.equal(replay.ok, true)
  assert.equal((replay.result as { replayed: boolean }).replayed, true)
  assert.equal(h.getRuns(), 1)

  const drained = await h.worker.drain(2000)
  assert.equal(drained.drained, true)
  assert.equal(h.worker.state, 'stopped')

  const events = h.worker.eventsAfter('owner-a', '10', 'run-1', 0)
  assert.deepEqual(events.map(e => e.kind), ['run.accepted', 'run.delta', 'run.completed'])
  assert.deepEqual(events.map(e => e.sequence), [1, 2, 3])

  const afterDrain = await h.worker.handle({ ...start, requestId: 's3', runId: 'run-2', payload: { generation: 1, input: 'late', operationId: 'op-2' } })
  assert.equal(afterDrain.ok, false)
  assert.equal(afterDrain.error?.code, 'conflict')
})

test('事件续订和取消均绑定账号、会话及运行，停止后不能通过握手重新接单', async () => {
  const { worker } = makeHarness({ currentGen: 1 })
  const base = { protocolVersion: AGENT_WORKER_PROTOCOL_VERSION, requestId: 'check', timestamp: now() }
  const handshake = { ...base, type: 'worker.handshake' as const,
    payload: { minProtocolVersion: 1, maxProtocolVersion: 1, hostKind: 'desktop', workerId: 'w-test-1' } }
  assert.equal((await worker.handle({ ...handshake, payload: { ...handshake.payload, workerId: 'wrong' } })).ok, false)
  assert.equal((await worker.handle(handshake)).ok, true)
  const id = { ...base, ownerId: 'a', sessionId: '1', runId: 'shared' }
  const start = { ...id, type: 'run.start' as const, payload: { generation: 1, operationId: 'op', input: 'hi' } }
  assert.equal((await worker.handle({ ...start, payload: { ...start.payload, generation: 2 } })).ok, false)
  assert.equal((await worker.handle({ ...start, ownerId: 'untrusted' })).ok, false)
  assert.equal((await worker.handle(start)).ok, true)
  for (const other of [{ ...id, ownerId: 'b' }, { ...id, sessionId: '2' }]) {
    assert.deepEqual((await worker.handle({ ...other, type: 'events.subscribe',
      payload: { runId: id.runId, afterSequence: 0 } })).result, { runId: id.runId, events: [] })
    assert.deepEqual((await worker.handle({ ...other, type: 'run.cancel', payload: {} })).result,
      { runId: id.runId, cancelled: false })
  }
  assert.equal((await worker.handle({ ...start, payload: { ...start.payload, operationId: 'other' } })).ok, false)
  await worker.drain()
  assert.equal(worker.eventsAfter('a', '1', 'shared', 0).at(-1)?.kind, 'run.completed')
  assert.equal((await worker.handle(handshake)).ok, false)
  assert.equal(worker.state, 'stopped')
})

test('收据写入期间排空，已接收的任务保留至终态，超时后不再接单', async () => {
  const recording = Promise.withResolvers<void>()
  const recorded = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const worker = createAgentWorker({
    workerId: 'test', hostKind: 'desktop', authorize: async owner => owner !== 'untrusted', migrationReady: async () => true,
    lease: {
      currentGeneration: async () => 1,
      async recordStart() {
        recording.resolve()
        await recorded.promise
        return { accepted: true, replayed: false }
      },
    },
    executeRun: () => finish.promise,
  })
  const base = { protocolVersion: AGENT_WORKER_PROTOCOL_VERSION, requestId: 'r', timestamp: now() }
  await worker.handle({ ...base, type: 'worker.handshake',
    payload: { minProtocolVersion: 1, maxProtocolVersion: 1, hostKind: 'desktop', workerId: 'test' } })
  const started = worker.handle({ ...base, type: 'run.start', ownerId: 'a', sessionId: 's', runId: 'run',
    payload: { operationId: 'op', generation: 1, input: 'test' } })
  await recording.promise
  assert.deepEqual(await worker.drain(1), { drained: false, remainingRuns: 1 })
  recorded.resolve()
  assert.equal((await started).ok, true)
  assert.equal(worker.state, 'draining')
  finish.resolve()
  assert.deepEqual(await worker.drain(), { drained: true, remainingRuns: 0 })
  assert.equal(worker.state, 'stopped')
})

test('桌面恢复失败可以重试，并发恢复只执行一次，关闭等待接单并阻止新任务', async () => {
  let recoveries = 0, closes = 0
  const worker = createDesktopAgentWorker({
    async reconcileInterruptedRuns() {
      if (++recoveries === 1) throw new Error('数据库未就绪')
    },
    async close() { closes++ },
  }, () => new Error('已关闭'))
  await assert.rejects(worker.recover(), /数据库未就绪/)
  await Promise.all([worker.recover(), worker.recover()])
  assert.equal(recoveries, 2)
  const pending = Promise.withResolvers<void>()
  const accept = worker.bind(() => pending.promise)
  const started = accept()
  const closed = Promise.all([worker.close(), worker.close()])
  await assert.rejects(accept(), /已关闭/)
  await assert.rejects(worker.guard(async () => {})(), /已关闭/)
  assert.equal(closes, 0)
  pending.resolve()
  await Promise.all([started, closed])
  assert.equal(closes, 1)
})
