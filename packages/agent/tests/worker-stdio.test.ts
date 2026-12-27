import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import {
  AGENT_WORKER_PROTOCOL_VERSION,
  MAX_WORKER_FRAME_BYTES,
  decodeWorkerResponse,
  encodeWorkerFrame,
  type WorkerResponseEnvelope,
} from '../dist/protocol/index.js'
import { runAgentWorkerStdio } from '../dist/worker/index.js'

test('runAgentWorkerStdio 支持 JSONL 帧握手、运行、事件续订、畸形帧拒收与优雅退出', async () => {
  const input = new PassThrough()
  const output = new PassThrough()
  const responses: WorkerResponseEnvelope[] = []
  let buffer = ''
  output.on('data', chunk => {
    buffer += chunk.toString('utf8')
    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 1)
      if (line.trim()) responses.push(decodeWorkerResponse(line))
    }
  })

  const loop = runAgentWorkerStdio(
    {
      workerId: 'w-stdio-1',
      hostKind: 'desktop',
      capabilities: ['projects.slice', 'stdio'],
      authorize: async owner => owner !== 'untrusted', migrationReady: async () => true,
      lease: {
        currentGeneration: async () => 1,
        recordStart: async () => ({ accepted: true, replayed: false }),
      },
      async executeRun({ ownerId, sessionId, runId, generation, text, emit }) {
        emit({ ownerId, sessionId, runId, generation, kind: 'run.delta', payload: { text } })
      },
      now: () => '2026-12-27T00:00:00.000Z',
    },
    { input, output },
  )

  // 发送畸形帧，应返回 invalid_request 且不崩溃
  input.write('not-json\n')
  input.write(Buffer.alloc(MAX_WORKER_FRAME_BYTES, 32))
  input.write('超限\r\n')
  // 发送合法握手
  input.write(
    encodeWorkerFrame({
      protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
      requestId: 'hs-1',
      type: 'worker.handshake',
      timestamp: '2026-12-27T00:00:00.000Z',
      payload: { minProtocolVersion: 1, maxProtocolVersion: 1, hostKind: 'desktop', workerId: 'w-stdio-1' },
    }),
  )
  // 启动 Run
  input.write(
    encodeWorkerFrame({
      protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
      requestId: 'run-req-1',
      ownerId: 'owner-a',
      sessionId: '1',
      runId: 'run-stdio-1',
      type: 'run.start',
      timestamp: '2026-12-27T00:00:00.000Z',
      payload: { generation: 1, input: 'ping', operationId: 'op-stdio-1' },
    }),
  )
  // 订阅事件（afterSequence: 1 应跳过 run.accepted，仅返回 delta 与 completed）
  input.write(
    encodeWorkerFrame({
      protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
      requestId: 'sub-1', ownerId: 'owner-a', sessionId: '1',
      type: 'events.subscribe',
      timestamp: '2026-12-27T00:00:00.000Z',
      payload: { runId: 'run-stdio-1', afterSequence: 1 },
    }),
  )
  // 优雅退出
  input.write(
    encodeWorkerFrame({
      protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
      requestId: 'shut-1',
      type: 'worker.shutdown',
      timestamp: '2026-12-27T00:00:00.000Z',
      payload: {},
    }),
  )

  input.write('not-processed\n')
  await loop
  assert.equal(responses.length, 6)
  assert.equal(responses[1]?.error?.message, '协议帧超限')

  const byId = new Map(responses.map(r => [r.requestId, r]))
  assert.equal(byId.get('unknown')?.ok, false)
  assert.equal(byId.get('unknown')?.error?.code, 'invalid_request')
  assert.equal(byId.get('hs-1')?.ok, true)
  assert.equal(byId.get('run-req-1')?.ok, true)
  assert.equal(byId.get('sub-1')?.ok, true)
  const subEvents = (byId.get('sub-1')?.result as { events: Array<{ kind: string; sequence: number }> }).events
  assert.deepEqual(subEvents.map(e => [e.sequence, e.kind]), [[2, 'run.delta'], [3, 'run.completed']])
  assert.equal(byId.get('shut-1')?.ok, true)
})
