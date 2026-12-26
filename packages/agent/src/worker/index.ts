import {
  AGENT_WORKER_PROTOCOL_VERSION,
  WorkerHandshakePayloadSchema,
  WorkerRunStartPayloadSchema,
  WorkerSubscribePayloadSchema,
  type AgentWorkerLifecycleState,
  type AgentWorkerRunEvent,
  type WorkerRequestEnvelope,
  type WorkerResponseEnvelope,
} from '../protocol/index.js'

export interface AgentWorkerLeasePort {
  /** 获取当前运行代次；用于阻止旧代次 Worker 迟到提交。 */
  currentGeneration(ownerId: string, runId: string): Promise<number | null>
  /** 核验或登记 Run 请求幂等收据。 */
  recordStart(input: {
    ownerId: string
    sessionId: string
    runId: string
    operationId: string
    generation: number
    input: string
  }): Promise<{ accepted: boolean; replayed: boolean; reason?: 'stale_generation' | 'conflict' }>
}

export interface AgentWorkerPorts {
  workerId: string
  hostKind: 'desktop' | 'web-host' | 'saas'
  capabilities?: readonly string[]
  migrationReady(): Promise<boolean>
  lease: AgentWorkerLeasePort
  executeRun(input: {
    ownerId: string
    sessionId: string
    runId: string
    generation: number
    text: string
    signal: AbortSignal
    emit(event: Omit<AgentWorkerRunEvent, 'sequence' | 'eventId' | 'timestamp'>): void
  }): Promise<void>
  now?(): string
}

export interface AgentWorkerInstance {
  readonly state: AgentWorkerLifecycleState
  handle(request: WorkerRequestEnvelope): Promise<WorkerResponseEnvelope>
  drain(deadlineMs?: number): Promise<{ drained: boolean; remainingRuns: number }>
  eventsAfter(runId: string, afterSequence: number): readonly AgentWorkerRunEvent[]
}

/** 统一 Agent Worker 运行器。导入本模块不会自行启动监听，须由宿主显式调用。 */
export function createAgentWorker(ports: AgentWorkerPorts): AgentWorkerInstance {
  const now = ports.now ?? (() => new Date().toISOString())
  let state: AgentWorkerLifecycleState = 'initializing'
  let handshaked = false
  const activeRuns = new Map<string, { controller: AbortController; generation: number; promise: Promise<void> }>()
  const eventLogs = new Map<string, AgentWorkerRunEvent[]>()
  const sequences = new Map<string, number>()

  function appendEvent(raw: Omit<AgentWorkerRunEvent, 'sequence' | 'eventId' | 'timestamp'>) {
    const next = (sequences.get(raw.runId) ?? 0) + 1
    sequences.set(raw.runId, next)
    const event: AgentWorkerRunEvent = {
      ...raw,
      sequence: next,
      eventId: `${raw.runId}:${next}`,
      timestamp: now(),
    }
    const list = eventLogs.get(raw.runId) ?? []
    list.push(event)
    eventLogs.set(raw.runId, list)
  }

  function ok(requestId: string, result: unknown): WorkerResponseEnvelope {
    return {
      protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
      requestId,
      ok: true,
      result,
      timestamp: now(),
    }
  }

  function fail(
    requestId: string,
    code: NonNullable<WorkerResponseEnvelope['error']>['code'],
    message: string,
    retryable = false,
  ): WorkerResponseEnvelope {
    return {
      protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
      requestId,
      ok: false,
      error: { code, message, retryable },
      timestamp: now(),
    }
  }

  async function drain(deadlineMs = 5_000): Promise<{ drained: boolean; remainingRuns: number }> {
    state = 'draining'
    if (activeRuns.size === 0) {
      state = 'stopped'
      return { drained: true, remainingRuns: 0 }
    }
    const pending = [...activeRuns.values()].map(item => item.promise.catch(() => undefined))
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined
    const finished = await Promise.race([
      Promise.all(pending).then(() => true),
      new Promise<boolean>(resolve => {
        timeoutHandle = setTimeout(() => resolve(false), deadlineMs)
        timeoutHandle.unref?.()
      }),
    ])
    if (timeoutHandle) clearTimeout(timeoutHandle)
    const remaining = activeRuns.size
    if (finished || remaining === 0) state = 'stopped'
    return { drained: remaining === 0, remainingRuns: remaining }
  }

  async function handle(request: WorkerRequestEnvelope): Promise<WorkerResponseEnvelope> {
    if (request.protocolVersion !== AGENT_WORKER_PROTOCOL_VERSION) {
      return fail(request.requestId, 'version_mismatch', 'Worker 协议版本不兼容')
    }

    if (request.type === 'worker.handshake') {
      const parsed = WorkerHandshakePayloadSchema.safeParse(request.payload)
      if (!parsed.success) return fail(request.requestId, 'invalid_request', '握手参数无效')
      if (
        AGENT_WORKER_PROTOCOL_VERSION < parsed.data.minProtocolVersion ||
        AGENT_WORKER_PROTOCOL_VERSION > parsed.data.maxProtocolVersion
      ) {
        return fail(request.requestId, 'version_mismatch', '宿主与 Worker 协议版本范围无交集')
      }
      const ready = await ports.migrationReady()
      if (!ready) {
        return fail(request.requestId, 'storage_error', '数据库迁移尚未完成，暂不接单', true)
      }
      handshaked = true
      state = 'ready'
      return ok(request.requestId, {
        workerId: ports.workerId,
        hostKind: ports.hostKind,
        protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
        capabilities: [...(ports.capabilities ?? [])],
        state,
      })
    }

    if (request.type === 'worker.health') {
      return ok(request.requestId, {
        workerId: ports.workerId,
        state,
        handshaked,
        activeRuns: activeRuns.size,
      })
    }

    if (request.type === 'worker.drain' || request.type === 'worker.shutdown') {
      const result = await drain()
      return ok(request.requestId, { ...result, state })
    }

    if (!handshaked) {
      return fail(request.requestId, 'conflict', 'Worker 尚未完成握手')
    }

    if (request.type === 'events.subscribe') {
      const parsed = WorkerSubscribePayloadSchema.safeParse(request.payload)
      if (!parsed.success) return fail(request.requestId, 'invalid_request', '事件订阅参数无效')
      const events = (eventLogs.get(parsed.data.runId) ?? []).filter(event => event.sequence > parsed.data.afterSequence)
      return ok(request.requestId, { runId: parsed.data.runId, events })
    }

    if (request.type === 'run.cancel') {
      if (!request.runId) return fail(request.requestId, 'invalid_request', '缺少 runId')
      const current = activeRuns.get(request.runId)
      if (!current) return ok(request.requestId, { runId: request.runId, cancelled: false })
      current.controller.abort(new Error('cancelled_by_host'))
      return ok(request.requestId, { runId: request.runId, cancelled: true })
    }

    if (request.type === 'run.start' || request.type === 'run.resume') {
      if (state === 'draining' || state === 'stopped') {
        return fail(request.requestId, 'conflict', 'Worker 正在排空或已停止，拒绝新任务', true)
      }
      if (!request.ownerId || !request.sessionId || !request.runId) {
        return fail(request.requestId, 'invalid_request', '缺少 ownerId、sessionId 或 runId')
      }
      const parsed = WorkerRunStartPayloadSchema.safeParse(request.payload)
      if (!parsed.success) return fail(request.requestId, 'invalid_request', 'Run 启动参数无效')

      const activeGeneration = await ports.lease.currentGeneration(request.ownerId, request.runId)
      if (activeGeneration !== null && parsed.data.generation < activeGeneration) {
        return fail(request.requestId, 'stale_generation', '当前执行代次已过期，拒绝旧 Worker 提交')
      }

      const startRecord = await ports.lease.recordStart({
        ownerId: request.ownerId,
        sessionId: request.sessionId,
        runId: request.runId,
        operationId: parsed.data.operationId,
        generation: parsed.data.generation,
        input: parsed.data.input,
      })
      if (!startRecord.accepted) {
        const code = startRecord.reason === 'stale_generation' ? 'stale_generation' : 'conflict'
        return fail(request.requestId, code, 'Run 启动请求被租约或幂等校验拒绝')
      }
      if (startRecord.replayed) {
        return ok(request.requestId, { runId: request.runId, accepted: true, replayed: true })
      }

      const ownerId = request.ownerId
      const sessionId = request.sessionId
      const runId = request.runId
      const controller = new AbortController()
      state = 'running'
      appendEvent({ ownerId, sessionId, runId, generation: parsed.data.generation, kind: 'run.accepted', payload: {} })

      const promise = (async () => {
        try {
          await ports.executeRun({
            ownerId,
            sessionId,
            runId,
            generation: parsed.data.generation,
            text: parsed.data.input,
            signal: controller.signal,
            emit: event => appendEvent(event),
          })
          if (controller.signal.aborted) {
            appendEvent({ ownerId, sessionId, runId, generation: parsed.data.generation, kind: 'run.cancelled', payload: {} })
          } else {
            appendEvent({ ownerId, sessionId, runId, generation: parsed.data.generation, kind: 'run.completed', payload: {} })
          }
        } catch {
          appendEvent({
            ownerId,
            sessionId,
            runId,
            generation: parsed.data.generation,
            kind: controller.signal.aborted ? 'run.cancelled' : 'run.failed',
            payload: controller.signal.aborted ? {} : { code: 'internal_error' },
          })
        } finally {
          activeRuns.delete(runId)
          if (state === 'running' && activeRuns.size === 0) state = 'ready'
        }
      })()

      activeRuns.set(runId, { controller, generation: parsed.data.generation, promise })
      return ok(request.requestId, { runId, accepted: true, replayed: false })
    }

    return fail(request.requestId, 'invalid_request', '未知 Worker 操作')
  }

  return {
    get state() {
      return state
    },
    handle,
    drain,
    eventsAfter(runId, afterSequence) {
      return (eventLogs.get(runId) ?? []).filter(event => event.sequence > afterSequence)
    },
  }
}

export { runAgentWorkerStdio, type AgentWorkerStdioOptions } from './stdio.js'
