import { parentPort, workerData } from 'node:worker_threads'
import { createLoopScopeTrace } from '@gugu/loopscope'
import { createNodeProviderTransport } from '@gugu/model-gateway/providers/transport/node'
import type { AgentObservation } from '@gugu/agent/observation'

export type TraceSource = 'desktop' | 'web' | 'scheduled' | 'im' | 'reflection'
type SessionMetadata = { title?: string; imPlatform?: string }
export type LoopScopeWorkerMessage =
  | { kind: 'record'; id: number; source: TraceSource; event: AgentObservation }
  | { kind: 'metadata'; id: number; value?: SessionMetadata }
  | { kind: 'response'; id: number; status: number }
  | { kind: 'close' }
export type LoopScopeWorkerReply =
  | { kind: 'request'; id: number; path: string; body: Uint8Array }
  | { kind: 'abort'; id: number }
  | { kind: 'recorded'; id: number }
  | { kind: 'metadata'; id: number; sessionId: string }

const port = parentPort!
const { endpoint, relay } = workerData as { endpoint: string; relay: boolean }
const transport = relay ? undefined : createNodeProviderTransport({
  allowLocal: true, trustEnvironment: false, connectTimeoutMs: 5000, writeTimeoutMs: 10_000,
})
const metadata = new Map<number, (value?: SessionMetadata) => void>()
let sequence = 0
function reply(message: LoopScopeWorkerReply) { port.postMessage(message) }
const collectors = new Map<TraceSource, ReturnType<typeof createLoopScopeTrace>>()
const requests = new Map<number, (status: number) => void>()
// Web 只传输序列化后的脱敏快照，避免在运行线程重复克隆和编码整份历史。
const hostTransport: Parameters<typeof createLoopScopeTrace>[0]['transport'] = {
  async request(input, signal) {
    if (signal.aborted) return { status: 0 }
    const body = new TextEncoder().encode(JSON.stringify(input.body))
    const path = input.url.slice((endpoint + '/api/collector/').length)
    const id = ++sequence
    const abort = () => {
      reply({ kind: 'abort', id })
      requests.get(id)?.(0)
    }
    try {
      return await new Promise<{ status: number }>(resolve => {
        requests.set(id, status => resolve({ status }))
        signal.addEventListener('abort', abort, { once: true })
        port.postMessage({ kind: 'request', id, path, body } satisfies LoopScopeWorkerReply, [body.buffer])
      })
    } finally {
      requests.delete(id)
      signal.removeEventListener('abort', abort)
    }
  },
}
function collectorFor(source: TraceSource) {
  const existing = collectors.get(source)
  if (existing) return existing
  const trace = createLoopScopeTrace({
    endpoint, source, transport: transport ?? hostTransport,
    resolveSessionMetadata: source === 'desktop' ? sessionId => {
      const id = ++sequence
      return new Promise<SessionMetadata | undefined>(resolve => {
        metadata.set(id, resolve)
        reply({ kind: 'metadata', id, sessionId })
      })
    } : undefined,
  })
  collectors.set(source, trace)
  return trace
}

port.on('message', (message: LoopScopeWorkerMessage) => {
  switch (message.kind) {
    case 'record':
      try { collectorFor(message.source).record(message.event) }
      catch { /* 单条采集失败不影响后续观测。 */ }
      finally { reply({ kind: 'recorded', id: message.id }) }
      break
    case 'response': requests.get(message.id)?.(message.status); break
    case 'metadata': {
      const resolve = metadata.get(message.id)
      metadata.delete(message.id)
      resolve?.(message.value)
      break
    }
    case 'close':
      void Promise.all([...collectors.values()].map(trace => trace.close())).finally(async () => {
        await transport?.close()
        port.close()
      })
      break
  }
})
