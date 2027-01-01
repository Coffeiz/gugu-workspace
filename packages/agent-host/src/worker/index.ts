import {
  AGENT_WORKER_PROTOCOL_VERSION,
  WorkerHandshakePayloadSchema,
  WorkerRunStartPayloadSchema,
  WorkerSubscribePayloadSchema,
  type AgentWorkerLifecycleState,
  type AgentWorkerRunEvent,
  type WorkerRequestEnvelope,
  type WorkerResponseEnvelope,
} from '@gugu/agent/protocol'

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
  /** 必须使用连接绑定的可信身份核对请求，不能仅依赖帧内的标识。 */
  authorize(ownerId: string, sessionId: string, runId: string): Promise<boolean>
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
  eventsAfter(ownerId: string, sessionId: string, runId: string, afterSequence: number): readonly AgentWorkerRunEvent[]
}

/** 统一 Agent Worker 运行器。导入本模块不会自行启动监听，须由宿主显式调用。 */
export function createAgentWorker(ports: AgentWorkerPorts): AgentWorkerInstance {
  const now = ports.now ?? (() => new Date().toISOString())
  let state: AgentWorkerLifecycleState = 'initializing'
  let handshaked = false
  const activeRuns = new Map<string, { controller: AbortController; operationId: string }>()
  const eventLogs = new Map<string, AgentWorkerRunEvent[]>()
  const sequences = new Map<string, number>()

  const pendingStarts = new Set<string>()
  const drained = new Set<() => void>()
  const keyOf = (owner: string, session: string, run: string) => JSON.stringify([owner, session, run])
  function eventsAfter(owner: string, session: string, run: string, after: number) {
    return (eventLogs.get(keyOf(owner, session, run)) ?? []).filter(event => event.sequence > after)
  }

  function appendEvent(raw: Omit<AgentWorkerRunEvent, 'sequence' | 'eventId' | 'timestamp'>) {
    const key = keyOf(raw.ownerId, raw.sessionId, raw.runId)
    const next = (sequences.get(key) ?? 0) + 1
    sequences.set(key, next)
    const event: AgentWorkerRunEvent = {
      ...raw,
      sequence: next,
      eventId: `${raw.runId}:${next}`,
      timestamp: now(),
    }
    const list = eventLogs.get(key) ?? []
    list.push(event)
    eventLogs.set(key, list)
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

  const stopping = () => state === 'draining' || state === 'stopped'
  const remainingRuns = () => activeRuns.size + pendingStarts.size
  function settle() {
    if (remainingRuns() === 0) {
      if (state === 'draining') {
        state = 'stopped'
        for (const done of drained) done()
      }
      else if (state === 'running') state = 'ready'
    }
  }
  async function drain(deadlineMs = 5_000): Promise<{ drained: boolean; remainingRuns: number }> {
    state = 'draining'
    if (remainingRuns() === 0) {
      state = 'stopped'
      return { drained: true, remainingRuns: 0 }
    }
    await new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer)
        drained.delete(done)
        resolve()
      }
      const timer = setTimeout(done, deadlineMs)
      drained.add(done)
    })
    const remaining = remainingRuns()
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
      if (stopping()) return fail(request.requestId, 'conflict', '已停止接单')
      if (parsed.data.hostKind !== ports.hostKind || parsed.data.workerId !== ports.workerId)
        return fail(request.requestId, 'conflict', '宿主或实例不匹配')
      if (handshaked) return fail(request.requestId, 'conflict', '已完成握手')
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
      if (!request.ownerId || !request.sessionId || (request.runId && request.runId !== parsed.data.runId))
        return fail(request.requestId, 'invalid_request', '事件订阅身份无效')
      if (!await ports.authorize(request.ownerId, request.sessionId, parsed.data.runId))
        return fail(request.requestId, 'conflict', '无权访问该运行')
      const events = eventsAfter(request.ownerId, request.sessionId, parsed.data.runId, parsed.data.afterSequence)
      return ok(request.requestId, { runId: parsed.data.runId, events })
    }

    if (request.type === 'run.cancel') {
      if (!request.ownerId || !request.sessionId || !request.runId) return fail(request.requestId, 'invalid_request', '取消身份无效')
      if (!await ports.authorize(request.ownerId, request.sessionId, request.runId))
        return fail(request.requestId, 'conflict', '无权访问该运行')
      const current = activeRuns.get(keyOf(request.ownerId, request.sessionId, request.runId))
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

      const key = keyOf(request.ownerId, request.sessionId, request.runId)
      const current = activeRuns.get(key)
      if (current && current.operationId !== parsed.data.operationId)
        return fail(request.requestId, 'conflict', '运行已在执行')
      if (pendingStarts.has(key)) return fail(request.requestId, 'conflict', '运行正在登记', true)
      pendingStarts.add(key)
      try {
        if (!await ports.authorize(request.ownerId, request.sessionId, request.runId))
          return fail(request.requestId, 'conflict', '无权访问该运行')
        const activeGeneration = await ports.lease.currentGeneration(request.ownerId, request.runId)
        if (activeGeneration !== null && parsed.data.generation !== activeGeneration) {
          return fail(request.requestId, 'stale_generation', '当前执行代次已过期，拒绝旧 Worker 提交')
        }

        if (stopping()) return fail(request.requestId, 'conflict', '已停止接单')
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

        if (activeRuns.has(key)) return fail(request.requestId, 'conflict', '运行已在执行')
        const ownerId = request.ownerId
        const sessionId = request.sessionId
        const runId = request.runId
        const controller = new AbortController()
        if (!stopping()) state = 'running'
        appendEvent({ ownerId, sessionId, runId, generation: parsed.data.generation, kind: 'run.accepted', payload: {} })

        void Promise.resolve().then(async () => {
          try {
            await ports.executeRun({
              ownerId,
              sessionId,
              runId,
              generation: parsed.data.generation,
              text: parsed.data.input,
              signal: controller.signal,
              emit: event => {
                if (activeRuns.get(key)?.controller === controller)
                  appendEvent({ ...event, ownerId, sessionId, runId, generation: parsed.data.generation })
              },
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
            activeRuns.delete(key)
            settle()
          }
        })

        activeRuns.set(key, { controller, operationId: parsed.data.operationId })
        return ok(request.requestId, { runId, accepted: true, replayed: false })
      } finally {
        pendingStarts.delete(key)
        settle()
      }
    }

    return fail(request.requestId, 'invalid_request', '未知 Worker 操作')
  }

  return {
    get state() {
      return state
    },
    handle,
    drain,
    eventsAfter,
  }
}

export { runAgentWorkerStdio, type AgentWorkerStdioOptions } from './stdio.js'

export { createAgentDispatchSupervisor, agentDispatchReadyChannel } from '@gugu/agent/harness/scheduling/dispatch-supervisor'
export { createAgentDispatchWorker } from '@gugu/agent/harness/scheduling/dispatch-worker'
export { createAgentDispatchRuntime } from './dispatch.js'
export { createDesktopAgentWorker } from './lifecycle.js'
