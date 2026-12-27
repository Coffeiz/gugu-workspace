import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  AGENT_WORKER_PROTOCOL_VERSION,
  MAX_WORKER_FRAME_BYTES,
  decodeWorkerRequest,
  decodeWorkerResponse,
  encodeWorkerFrame,
} from '../dist/protocol/index.js'

test('protocol 入口不依赖核心业务、数据库、Electron 或宿主运行时', () => {
  const source = readFileSync(new URL('../src/protocol/index.ts', import.meta.url), 'utf8')
  assert.equal(/@gugu\/core|kysely|electron|fastify|pg\b|better-sqlite3/i.test(source), false)
  assert.equal(/node:fs|node:http|node:child_process/i.test(source), false)
})

test('Worker 协议帧编解码往返一致且拒绝超长帧与版本不符', () => {
  const req = {
    protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
    requestId: 'req-1',
    type: 'worker.health' as const,
    timestamp: '2026-12-27T00:00:00.000Z',
    payload: {},
  }
  const encoded = encodeWorkerFrame(req)
  assert.ok(encoded.endsWith('\n'))
  assert.deepEqual(decodeWorkerRequest(encoded.trim()), req)

  const res = {
    protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
    requestId: 'req-1',
    ok: true,
    result: { state: 'ready' },
    timestamp: '2026-12-27T00:00:00.000Z',
  }
  assert.deepEqual(decodeWorkerResponse(encodeWorkerFrame(res).trim()), res)

  assert.throws(() => decodeWorkerRequest(' '.repeat(MAX_WORKER_FRAME_BYTES + 1)), RangeError)
  assert.throws(() => decodeWorkerRequest(JSON.stringify({ ...req, protocolVersion: 2 })))
})

test('多字节字符按 UTF-8 字节限制帧大小', () => {
  const response = { protocolVersion: AGENT_WORKER_PROTOCOL_VERSION, requestId: 'r', timestamp: 'now', ok: true,
    result: '字'.repeat(Math.ceil(MAX_WORKER_FRAME_BYTES / 3)) }
  assert.throws(() => encodeWorkerFrame(response), RangeError)
  assert.throws(() => decodeWorkerResponse(JSON.stringify(response)), RangeError)
})
