import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { defaultLoopScopeEndpoint, loopScopeTraceEnabled } from '@gugu/loopscope'
import type { ProviderTransport } from '@gugu/model-gateway/providers'
import type { AgentObservation, AgentObservationPort } from '@gugu/agent/observation'
import type { LoopScopeWorkerMessage, LoopScopeWorkerReply, TraceSource } from './loopscope-worker.js'

// 字节预算限制大正文积压，事件数限制大量小消息的跨线程排队。
const MAX_PENDING_BYTES = 192 * 1024 * 1024
const MAX_EVENT_BYTES = 60 * 1024 * 1024
const MAX_PENDING_EVENTS = 128
const TERMINAL_RESERVE_BYTES = 4 * 1024 * 1024
const TERMINAL_RESERVE_EVENTS = 12

// 估算跨线程复制成本，避免为了背压在数据线程上先编码一遍正文。
function observationWeight(value: unknown, limit: number): number {
  let remaining = limit
  function visit(item: unknown, depth: number) {
    remaining -= 64
    if (remaining < 0) return
    if (typeof item === 'string') remaining -= Buffer.byteLength(item)
    else if (item && typeof item === 'object') {
      if (depth >= 64) { remaining = -1; return }
      for (const key in item) {
        if (!Object.hasOwn(item, key)) continue
        remaining -= Buffer.byteLength(key)
        visit((item as Record<string, unknown>)[key], depth + 1)
        if (remaining < 0) return
      }
    }
  }
  visit(value, 0)
  return limit - remaining
}

// 每个宿主一个采集线程，按来源分区。网络权限由原宿主的受信传输决定。
export function createLoopScopeWorker(options: {
  enabled?: string
  endpoint?: string
  transport?: ProviderTransport
  readMetadata?(sessionId: string): Promise<{ title?: string; imPlatform?: string } | undefined>
}) {
  if (!loopScopeTraceEnabled(options.enabled)) return undefined
  const endpoint = options.endpoint?.trim().replace(/\/+$/, '') || defaultLoopScopeEndpoint
  try {
    const parsed = new URL(endpoint)
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) return undefined
  } catch { return undefined }
  let worker: Worker
  try {
    worker = new Worker(createRequire(import.meta.url).resolve('@gugu/agent-host/observation/loopscope-worker'), {
      workerData: { endpoint, relay: !!options.transport }, execArgv: [],
    })
  } catch {
    return undefined
  }
  let stopped = false
  let closing: Promise<void> | undefined
  let sequence = 0
  let pendingBytes = 0
  const requests = new Map<number, AbortController>()
  const pending = new Map<number, number>()
  const droppedRuns = new Set<string>()
  let resolveExit: () => void
  const exited = new Promise<void>(resolve => { resolveExit = resolve })
  worker.on('exit', () => {
    stopped = true
    for (const controller of requests.values()) controller.abort()
    requests.clear()
    pending.clear()
    pendingBytes = 0
    resolveExit()
  })
  worker.on('error', () => { stopped = true })

  function post(message: LoopScopeWorkerMessage) {
    if (stopped) return false
    try { worker.postMessage(message); return true }
    catch { return false }
  }
  async function relay({ id, path, body }: Extract<LoopScopeWorkerReply, { kind: 'request' }>) {
    if (!options.transport || !/^runs(?:\/[^/?#]+\/finish)?$/.test(path)) {
      post({ kind: 'response', id, status: 0 })
      return
    }
    const controller = new AbortController()
    requests.set(id, controller)
    try {
      const response = await options.transport.request({
        url: endpoint + '/api/collector/' + path, method: 'POST', allowLocal: true,
        headers: { 'content-type': 'application/json' }, body,
      }, controller.signal)
      await response.cancel()
      post({ kind: 'response', id, status: response.status })
    } catch {
      post({ kind: 'response', id, status: 0 })
    } finally { requests.delete(id) }
  }
  worker.on('message', (message: LoopScopeWorkerReply) => {
    if (message.kind === 'request') { void relay(message); return }
    if (message.kind === 'abort') { requests.get(message.id)?.abort(); return }
    if (message.kind === 'metadata') {
      if (!options.readMetadata) { post({ kind: 'metadata', id: message.id }); return }
      void options.readMetadata(message.sessionId).catch(() => undefined).then(value => {
        post({ kind: 'metadata', id: message.id, value })
      })
      return
    }
    const size = pending.get(message.id)
    if (size === undefined) return
    pending.delete(message.id)
    pendingBytes -= size
  })
  worker.unref()

  function record(source: TraceSource, event: AgentObservation) {
    if (stopped || closing) return
    const run = JSON.stringify([source, event.identity.ownerId, event.identity.runId])
    function dropped() {
      if (droppedRuns.size < MAX_PENDING_EVENTS) droppedRuns.add(run)
    }
    const terminal = event.kind === 'run' && event.name === 'finished'
    const eventLimit = MAX_PENDING_EVENTS - (terminal ? 0 : TERMINAL_RESERVE_EVENTS)
    const bytesLeft = MAX_PENDING_BYTES - pendingBytes - (terminal ? 0 : TERMINAL_RESERVE_BYTES)
    if (pending.size >= eventLimit || bytesLeft <= 0) { dropped(); return }
    const observed = droppedRuns.has(run)
      ? { ...event, attributes: { ...event.attributes, observation_queue_dropped: true } }
      : event
    const budget = Math.min(bytesLeft, MAX_EVENT_BYTES)
    const size = observationWeight(observed, budget)
    if (size > budget) { dropped(); return }
    const id = ++sequence
    if (post({ kind: 'record', id, source, event: observed })) {
      pending.set(id, size)
      pendingBytes += size
      droppedRuns.delete(run)
    } else dropped()
  }
  return {
    forSource(source: TraceSource): AgentObservationPort { return { record: event => record(source, event) } },
    close() {
      if (closing) return closing
      closing = (async () => {
        worker.ref()
        if (!post({ kind: 'close' })) { await worker.terminate(); return }
        const timer = setTimeout(() => { void worker.terminate() }, 2500)
        try { await exited }
        finally { clearTimeout(timer) }
      })()
      return closing
    },
  }
}
