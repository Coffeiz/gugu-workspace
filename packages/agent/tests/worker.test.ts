import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_WORKER_PROTOCOL_VERSION } from '../dist/protocol/index.js'
import { createAgentWorker } from '../dist/worker/index.js'

const now = () => '2026-12-27T00:00:00.000Z'

function makeHarness(options: { migrationReady?: boolean; currentGen?: number } = {}) {
  const seen = new Map<string, { input: string; generation: number }>()
  let runs = 0
  const worker = createAgentWorker({
    workerId: 'w-test-1',
    hostKind: 'desktop',
    capabilities: ['projects.slice'],
    migrationReady: async () => options.migrationReady ?? true,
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
    payload: { minProtocolVersion: 2, maxProtocolVersion: 3, hostKind: 'desktop', workerId: 'w2' },
  })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.error?.code, 'version_mismatch')

  const okHandshake = await h.worker.handle({
    protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
    requestId: 'r3',
    type: 'worker.handshake',
    timestamp: now(),
    payload: { minProtocolVersion: 1, maxProtocolVersion: 1, hostKind: 'desktop', workerId: 'w2' },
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
    payload: { minProtocolVersion: 1, maxProtocolVersion: 1, hostKind: 'web-host', workerId: 'w-pg' },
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

  const events = h.worker.eventsAfter('run-1', 0)
  assert.deepEqual(events.map(e => e.kind), ['run.accepted', 'run.delta', 'run.completed'])
  assert.deepEqual(events.map(e => e.sequence), [1, 2, 3])

  const afterDrain = await h.worker.handle({ ...start, requestId: 's3', runId: 'run-2', payload: { generation: 1, input: 'late', operationId: 'op-2' } })
  assert.equal(afterDrain.ok, false)
  assert.equal(afterDrain.error?.code, 'conflict')
})
