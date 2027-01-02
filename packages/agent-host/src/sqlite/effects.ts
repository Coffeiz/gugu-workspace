import type { Kysely, Transaction } from 'kysely'
import type { Database } from '@gugu/database/schema'
import { prepareReflectionTurn, type VerifiedUserAnchor } from '@gugu/agent/harness/effects/plan'
import { createCommittedWorker, type EffectClaim, type EffectResult } from '@gugu/agent/harness/effects/worker'
import { sqliteAgentRunScope } from '@gugu/agent/harness/persistence/identity'
import type { CanonicalRunHistory } from '@gugu/agent/harness/persistence/history-projection'
import type { CanonicalRunContext, RunCheckpoint, RunIdentity } from '@gugu/agent/models'
import { qualifiesReflectionTurn } from '@gugu/agent/memory/reflection/window'
import { createSqliteEffectQueue, stageSessionEffect, stageBoundWake, stageReflectionJob } from '@gugu/agent-store/effects/sqlite'
import { readDesktopImDelivery } from '@gugu/agent-store/subagent/ports'
import { createSqliteAgentRunStore } from './store.js'
import { loadSqliteAgentRunSecret } from './secret.js'

type Db = Kysely<Database>
type StreamMode = 'stream' | 'text' | 'unknown'
function streamGate(platform: string, connectionId: string) {
  let resolve!: (mode: StreamMode) => void
  const promise = new Promise<StreamMode>(ready => { resolve = ready })
  return { promise, resolve, platform, connectionId }
}
type Target = 'private' | 'group' | 'background'

/** 已经持有终态事务。私聊沿用原任务表，群聊和后台唤醒需要事务外重新授权，只登记引用。 */
export async function stageDesktopFinal(tx: Transaction<Database>, identity: RunIdentity, history: CanonicalRunHistory,
  checkpoint: RunCheckpoint<CanonicalRunContext>, target: Target, anchor?: VerifiedUserAnchor) {
  if (history.outcome !== 'success' || !history.text.trim()) return
  if (target === 'background') return stageBoundWake(tx, identity)
  if (history.text.length > 1_000_000) return
  const turn = prepareReflectionTurn(identity, history, checkpoint, anchor)
  if (!turn) return
  if (target === 'group') {
    await stageSessionEffect(tx, identity, 'im_reflection')
    return
  }
  if (!qualifiesReflectionTurn(turn)) return
  await stageReflectionJob(tx, identity, Number(turn.userMessageId), history.context.modelIdentity, history.text)
}

/** 后台消费者只持有宿主服务，不能复用已结束会话的模型、临时授权或内存正文。 */
export function createDesktopCommittedEffects(options: {
  db: Db; databasePath: string; ownerId: string
  observation?: import('@gugu/agent/observation').AgentObservationPort
  hostRequest(method: string, params: Record<string, unknown>, signal: AbortSignal): Promise<unknown>
  reflect(identity: RunIdentity, model: string, signal: AbortSignal): Promise<void>
  report(identity: RunIdentity, secret: string, result: EffectResult): void
  diagnose(reason: 'claim' | 'process' | 'receipt'): void
}) {
  const { db, databasePath, ownerId, hostRequest } = options
  // 仅正在投递增量的同轮等待流控。启动扫描没有存活流，直接按收据重建。
  const streams = new Map<string, ReturnType<typeof streamGate>>()
  async function process(job: EffectClaim, signal: AbortSignal): Promise<EffectResult> {
    const { identity } = job
    const { run } = sqliteAgentRunScope(identity)
    const stream = job.event === 'wake_final' ? streams.get(run) : undefined
    if (!stream) return deliver(job, signal, 'text')
    try {
      const channel = await stream.promise
      streams.delete(run)
      return await deliver(job, signal, channel)
    } finally {
      // 即使原绑定已撤销、密文无法读取或回报不得转发，也必须释放增量流。
      const { platform, connectionId } = stream
      await hostRequest('agent.im.wakeStream', { platform, connectionId, runId: run, action: 'close' },
        AbortSignal.timeout(10_000)).catch(() => {})
    }
  }
  async function deliver(job: EffectClaim, signal: AbortSignal, channel: StreamMode): Promise<EffectResult> {
    const { identity } = job
    const { session, run } = sqliteAgentRunScope(identity)
    if (channel === 'unknown') return 'unknown'
    signal.throwIfAborted()
    const secret = await loadSqliteAgentRunSecret(db, databasePath)
    const store = createSqliteAgentRunStore<CanonicalRunContext>(db, secret, {
      async writeHistory() { throw new Error('提交后消费者不可重写历史') },
    })
    const checkpoint = await store.read(identity)
    if (checkpoint?.status !== 'completed' || !checkpoint.context) return 'rejected'
    if (job.event === 'im_reflection') {
      await options.reflect(identity, checkpoint.context.modelIdentity, signal)
      return 'accepted'
    }
    const [event] = await store.readEventsAfter(identity, checkpoint.sequence - 1)
    const text = event?.payload.text
    if (event?.type !== 'final' || event.payload.status !== 'completed' || typeof text !== 'string' || !text.trim()) return 'rejected'
    const binding = await readDesktopImDelivery(db, ownerId, session, run, text)
    if (!binding) return 'rejected'
    const original = binding.event
    const params = { ...original, runId: run, sessionId: session }
    async function send(): Promise<EffectResult> {
      signal.throwIfAborted()
      if (!await job.beginSend()) return 'retry'
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(30_000)])
      if (channel === 'stream') {
        const result = await hostRequest('agent.im.wakeStream', { ...params, action: 'project',
          runEvent: { ...event, payload: { text, status: 'completed' } } }, deadline)
        if (result === 'accepted') return 'accepted'
        if (result !== 'unavailable' && result !== 'rejected') return 'unknown'
      }
      const result = await hostRequest('agent.im.replyWake', { ...original, text, deliveryId: run, recoverable: true }, deadline)
      return result === 'accepted' || result === 'unavailable' || result === 'rejected' ? result : 'unknown'
    }
    const result = await send()
    options.report(identity, secret, result)
    return result
  }
  const worker = createCommittedWorker(createSqliteEffectQueue(db, ownerId, Date.now, options.observation), process, options.diagnose)
  return {
    wake: worker.wake,
    busy: worker.busy,
    openStream(runId: string, route: { platform: string; connectionId: string }) {
      const stream = streamGate(route.platform, route.connectionId)
      streams.set(runId, stream)
      return (mode: 'stream' | 'text' | 'unknown' | 'closed') => {
        stream.resolve(mode === 'closed' ? 'text' : mode)
        if (mode === 'closed') streams.delete(runId)
        else worker.wake()
      }
    },
    async close() {
      for (const entry of streams.values()) entry.resolve('unknown')
      streams.clear()
      await worker.close()
    },
  }
}
