import { isPostgresChild, hasPostgresRunSchema, enqueuePostgresWake } from '@gugu/agent-store/run/postgres/control'
import { createSessionHistoryMaintenance } from '@gugu/agent-host/sessions/retention'
import { createSessionAttachmentCleanup } from '../attachments/retention.js'
import { sessionModelChoice } from '../../byok/model-catalog.js'
import { createSessionWorker, type SessionWorker } from '../../../workers/admission.js'
import { randomUUID } from 'node:crypto'
import { createAgentDispatchRuntime } from '@gugu/agent-host/worker'
import { createAgentInbox } from '@gugu/agent-store/subagent/inbox'
import { createAgentRunStateReader } from '@gugu/agent/harness/events/event-stream'
import { createSubagentDeliveryStore } from '@gugu/agent-store/subagent/registration'
import { flushBackgroundWaits, readBackgroundWakeCandidates, readNextBackgroundWaitDeadline } from '@gugu/agent-store/subagent/ports'
import type { AgentObservationPort } from '@gugu/agent/observation'
import type { CanonicalRunContext, RunIdentity } from '@gugu/agent/models'
import type { Pool } from 'pg'
import type { Kysely } from 'kysely'
import type { Database } from '@gugu/core/data'
import { createRedisAgentCancellationCommands } from '../../../adapters/cache/redis-events.js'
import { createRedisLiveSubscription } from '../../../adapters/cache/redis-live-subscription.js'
import type { AgentChatInput, AgentChatService } from '../chat/routes.js'
import { createAgentRunEventStream } from '@gugu/agent-host/postgres/stream'
import { createPostgresAgentDispatch, type AgentDispatchLease, type RunModelPin } from '@gugu/agent-store/run/postgres/dispatch'
import { createRedisAgentRunCancellationPort } from '@gugu/agent-host/postgres/cancel'
import { createPostgresAgentRunStore } from '@gugu/agent-host/postgres/store'
import { createPostgresAgentRunStartupStore, migrateWebSubagentStartups } from '@gugu/agent-store/run/postgres/start'
import { createPostgresWebAgentChatPreparation } from '../chat/web.js'

/**
 * Web Agent 的持久 Chat/dispatch 生命周期。业务上下文、Provider、工具授权与执行能力
 * 由调用方提供的 Reconstructor 负责；本模块只组合既有 Core Harness 与 PG/Redis 端口。
 */
export function createWebAgentRunLifecycle(options: {
  pool: Pick<Pool, 'query' | 'connect'>
  secretKey: string
  db?: Kysely<Database>
  background?: Pick<import('@gugu/agent-host/sessions/shell').BackgroundShell, 'startRecovery'>
  subagents?: Pick<ReturnType<typeof import('@gugu/agent/subagent/service').createSubagentService>, 'cancelChildren'>
  observation?: AgentObservationPort
  runAgent?: SessionWorker
  storageRoot?: string
  redisUrl: string
  automaticModeEnabled?: boolean
  dispatchTtlSeconds: number
  accessVersion(identity: RunIdentity): Promise<string>
  pin?(identity: RunIdentity, credentialId?: number | string | null, effort?: string): Promise<RunModelPin & { accessVersion: string }>
  reconstruct: ReturnType<typeof import('./reconstruct.js').createWebAgentReconstructor>
  reconstructChild?: ReturnType<typeof import('./reconstruct.js').createWebAgentReconstructor>
  project(event: import('@gugu/agent/models').RunEvent): Promise<readonly import('../chat/routes.js').AgentChatEvent[]>
  diagnose(code: 'scan_failed' | 'worker_failed' | 'subscription_failed'): void
}): { service: AgentChatService; start(): Promise<void>; close(): Promise<void> } {
  if (!options.redisUrl.trim()) throw new TypeError('Web Agent 持久运行需要 Redis')
  if (!options.secretKey.trim()) throw new TypeError('Web Agent 持久运行密钥未配置')
  const history = options.db && options.storageRoot ? createSessionHistoryMaintenance(options.db, 'postgres',
    createSessionAttachmentCleanup(options.pool, options.storageRoot)) : undefined
  const redis = createRedisAgentCancellationCommands(options.redisUrl)
  const subscribe = createRedisLiveSubscription(options.redisUrl)
  const dispatch = createPostgresAgentDispatch(options.pool, options.secretKey, undefined, ['web'], { subagentWaits: Boolean(options.db) })
  const startup = createPostgresAgentRunStartupStore(options.pool)
  // 该 store 仅为事件读取提供解密和 owner 约束；实际提交由每个 Reconstructor
  // 的绑定 history writer 执行，避免从全局默认值推断模型用量配置。
  const eventStore = createPostgresAgentRunStore<CanonicalRunContext>(options.pool, options.secretKey, {
    async writeHistory() { throw new Error('只读 Agent event store 不接受历史写入') },
  })
  const events = createAgentRunEventStream({
    readEventsAfter: eventStore.readEventsAfter,
    readState: createAgentRunStateReader({ read: dispatch.readStreamCheckpoint }, startup, dispatch),
  }, redis, subscribe)
  const preparation = createPostgresWebAgentChatPreparation(options.pool, {
    storageRoot: options.storageRoot,
    dispatchSecret: options.secretKey,
    dispatchTtlSeconds: options.dispatchTtlSeconds,
    automaticModeEnabled: options.automaticModeEnabled === true,
    observation: options.observation,
  })
  const cancellation = createRedisAgentRunCancellationPort(redis, subscribe)
  const runAgent = options.runAgent ?? createSessionWorker()
  async function isChild(owner: string, session: string) {
    if (!options.reconstructChild) return false
    return isPostgresChild(options.pool, owner, session)
  }
  const backgroundWaitDb = options.db
  const backgroundInbox = backgroundWaitDb ? createAgentInbox(backgroundWaitDb, options.secretKey) : null
  async function enqueueWake(parent: RunIdentity) {
    const identity = { ...parent, runId: randomUUID() }
    const pin = await options.pin?.(identity, ...await sessionModelChoice(options.pool, identity))
    const accessVersion = pin?.accessVersion ?? await options.accessVersion(identity)
    await enqueuePostgresWake(options.pool, identity, options.secretKey, accessVersion, pin, options.dispatchTtlSeconds)
  }
  const db = options.db
  return createAgentDispatchRuntime<CanonicalRunContext, AgentDispatchLease, AgentChatInput>({
    dispatch,
    async recover() {
      if (!db) return true
      // 未初始化业务库时保留管理端配置入口，不启动恢复和调度。
      if (!await hasPostgresRunSchema(options.pool)) return false
      await migrateWebSubagentStartups(db, options.secretKey)
      await createSubagentDeliveryStore(db, options.secretKey, undefined, 'postgres').repairTerminalDeliveries(eventStore)
      await options.background?.startRecovery()
      return true
    },
    worker: {
      async reconstruct(lease) {
        const { ownerId, sessionId } = lease.identity
        return await isChild(ownerId, sessionId) ? options.reconstructChild!(lease) : options.reconstruct(lease)
      },
      async runExclusive(task, owner, session) {
        if (await isChild(owner, session)) return task()
        return runAgent(task, owner, session)
      },
      async afterSettled(owner, session) {
        await history?.afterSettled(owner, session, () => options.diagnose('worker_failed'))
      },
    },
    supervisor: {
      async nextScanDeadline() {
        return backgroundWaitDb ? readNextBackgroundWaitDeadline(backgroundWaitDb, null) : null
      },
      async scanReady(signal) {
        if (!backgroundWaitDb || !backgroundInbox || signal.aborted) return
        await flushBackgroundWaits(backgroundWaitDb, null, Date.now(), backgroundInbox.enqueueBackgroundWait)
        for (const candidate of await readBackgroundWakeCandidates(backgroundWaitDb, null, undefined, 'postgres')) {
          if (signal.aborted) break
          try { await enqueueWake(candidate) } catch { options.diagnose('scan_failed') }
        }
      },
      concurrency: 8, publish: redis.publish, subscribe, diagnose: options.diagnose,
    },
    chat: {
      cancellation: {
        ...cancellation,
        async request(identity) {
          await cancellation.request(identity)
          void options.subagents?.cancelChildren(identity).catch(() => options.diagnose('worker_failed'))
        },
      },
      async prepare(ownerId, input, origin) {
        const runId = randomUUID()
        const result = await preparation(ownerId, input, runId, {
          mode: 'dispatch', origin: origin ?? null,
          accessVersion: identity => options.accessVersion(identity),
          pin: options.pin,
          ttlSeconds: options.dispatchTtlSeconds,
        })
        return { identity: { ownerId, sessionId: String(result.sessionId), runId: result.runId }, userMessageId: result.userMessageId, replay: 'replay' in result }
      },
      events,
      project: options.project,
      async failStart(identity) { await startup.failStart(identity) },
    },
  })
}
