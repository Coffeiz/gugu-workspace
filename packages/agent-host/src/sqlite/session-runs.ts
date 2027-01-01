import { issueWakePrompt } from '@gugu/agent-store/interaction/wake-prompt'
import { createSqliteSessionDispatch, saveRunModel } from '@gugu/agent-store/run/sqlite/session-dispatch'
import {withChatReasoning} from '@gugu/model-gateway/providers'
import {sessionSettings} from '@gugu/core/host/sessions'
import { createSessionHistoryMaintenance } from '../sessions/retention.js'
import { randomUUID } from 'node:crypto'
import { admitSqliteBackgroundWake } from '@gugu/agent-store/run/sqlite/admission'
import type { createSqliteAgentAdmission } from './admission.js'
import type { DesktopAgentSource, DesktopGroupSender } from '@gugu/agent/sessions/ingress'
import type { DesktopAgentChatReference } from '@gugu/core/desktop'
import { createDesktopMcpCrypto } from '@gugu/core/host/tools'
import { consumeSqliteInteraction } from './interaction-consume.js'
import { InteractionConsumeError } from '@gugu/agent/interactions/consume-action'
import { InteractionTextError } from '@gugu/agent/interactions/consume-text'
import { createSubagentDeliveryStore } from '@gugu/agent-store/subagent/registration'
import { settleCancelledSqliteSubagentWait, settleClosedSqliteInteraction, settleStoppedSqliteAgentRun } from './recovery.js'
import type { SqlDataRuntime } from '@gugu/core/data'
import type { ProviderConfig } from '@gugu/model-gateway/providers'
import type { RagQueryEmbeddingSettings } from '@gugu/core/rag'
import type { CanonicalRunContext, RunCheckpoint, RunIdentity } from '@gugu/agent/models'
import type { createSqliteAgentRuntime } from '../sqlite.js'
import { createSqliteAgentRunStore } from './store.js'
import { readDesktopImDelivery } from '@gugu/agent-store/subagent/ports'
import { loadSqliteAgentRunSecret } from './secret.js'
import { CoreError } from '@gugu/core/contracts'
import { databaseTime, nowUtc } from '@gugu/core/data'

export function createDesktopSessionRuns(options: {
  db: SqlDataRuntime['db']
  databasePath: string
  ownerId: string
  admission: ReturnType<typeof createSqliteAgentAdmission>
  running: Map<number, { runId: string; cancel(): Promise<unknown>; done: Promise<void> }>
  runTasks: Set<Promise<void>>
  createRunRuntime: (sessionId: number, config: ProviderConfig, embedding?: RagQueryEmbeddingSettings,
    interactive?: boolean, resumeIdentity?: RunIdentity, modelId?: string, locale?: string, desktopChat?: boolean | 'background' | 'inbox') => Promise<{
    agent: ReturnType<typeof createSqliteAgentRuntime>
    checkpoint: RunCheckpoint<CanonicalRunContext> | null
  }>
  hostRequest: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
  reflectionModelIdentity: (config: ProviderConfig) => string
  isDesktopChatMessage: (clientId: string) => boolean
  scheduleAdmittedRuns: (secret: string) => void
  scheduleSubagentWake: (identity: RunIdentity) => void
  cancelChildren: (identity: RunIdentity) => Promise<void>
  notify: (sessionId: number, runId: string, interactionChanged?: true) => void
  deliverImSessionText?: (sessionId: number, runId: string, text: string) => Promise<void>
  openWakeStream: ReturnType<typeof import('./effects.js').createDesktopCommittedEffects>['openStream']
  deliverImSessionPrompt?: (sessionId: number, runId: string, prompt: {
    prompt_id: number; title?: string; body?: string; options: { id: string; label: string; token: string }[]
  }) => Promise<boolean>
}) {
  const { db, databasePath, ownerId, admission, running, runTasks, createRunRuntime, hostRequest,
    reflectionModelIdentity, isDesktopChatMessage, scheduleAdmittedRuns, scheduleSubagentWake, cancelChildren, notify,
    deliverImSessionText, deliverImSessionPrompt, openWakeStream } = options
  const responding = new Set<number>()

  const history = createSessionHistoryMaintenance(db, 'sqlite')
  async function finishRun(sessionId: number, runId: string) {
    if (running.get(sessionId)?.runId === runId) running.delete(sessionId)
    notify(sessionId, runId)
    await history.afterSettled(ownerId, sessionId)
  }

  const { runModel, resumeConfig, requeueUnstartedSessionDeliveries, pendingDeliveries, beginDelivery } =
    createSqliteSessionDispatch(db, ownerId)

  async function resumeCheckpoint(checkpoint: RunCheckpoint<CanonicalRunContext>, signal: AbortSignal) {
    if (!checkpoint.context || signal.aborted) return false
    const identity = checkpoint.identity
    const sessionId = Number(identity.sessionId)
    const modelId = await runModel(sessionId, identity.runId)
    let config = await hostRequest('agent.memory.resolveReflectionModel', {
      modelIdentity: checkpoint.context.modelIdentity, modelId,
    }, signal) as ProviderConfig | null
    if(config)config=await resumeConfig(sessionId,identity.runId,config)
    if (!config || reflectionModelIdentity(config) !== checkpoint.context.modelIdentity) return false
    signal.throwIfAborted()
    const embedding = await hostRequest('agent.memory.resolveEmbedding', {}, signal) as RagQueryEmbeddingSettings | null
    signal.throwIfAborted()
    const { agent } = await createRunRuntime(sessionId, config, embedding ?? undefined, true, identity, modelId ?? undefined)
    const iterator = agent.harness.resume(identity)
    try {
      let event = await iterator.next()
      while (!event.done && (event.value.sequence <= checkpoint.sequence
        || event.value.type !== 'run_resumed' && event.value.type !== 'final')) event = await iterator.next()
      if (event.done) {
        await agent.close()
        return false
      }
    } catch (error) {
      await iterator.return(undefined as never)
      await agent.close()
      throw error
    }
    const done = (async () => {
      try {
        for await (const _event of iterator) { /* 驱动运行继续提交事件。 */ }
      } catch (error) {
        await settleStoppedSqliteAgentRun(db, databasePath, identity, undefined, error)
        throw error
      } finally {
        try { await agent.close() }
        finally {
          await finishRun(sessionId, identity.runId)
        }
      }
    })()
    running.set(sessionId, { runId: identity.runId, cancel: () => agent.service.cancel(ownerId, sessionId), done })
    runTasks.add(done)
    void done.finally(() => runTasks.delete(done)).catch(() => {})
    return true
  }

  async function startBackgroundWake(parent: RunIdentity, signal: AbortSignal) {
    const sessionId = Number(parent.sessionId)
    if (running.has(sessionId) || responding.has(sessionId) || signal.aborted) return false
    const secret = await loadSqliteAgentRunSecret(db, databasePath)
    const store = createSqliteAgentRunStore<CanonicalRunContext>(db, secret, { async writeHistory() {} })
    const previous = await store.read(parent)
    if (previous?.status !== 'completed' || !previous.context) return false
    const modelId = await runModel(sessionId, parent.runId)
    let config = await hostRequest('agent.memory.resolveReflectionModel', {
      modelIdentity: previous.context.modelIdentity, modelId,
    }, signal) as ProviderConfig | null
    if(config)config=await resumeConfig(sessionId,parent.runId,config)
    if (!config || reflectionModelIdentity(config) !== previous.context.modelIdentity) return false
    const embedding = await hostRequest('agent.memory.resolveEmbedding', {}, signal) as RagQueryEmbeddingSettings | null
    signal.throwIfAborted()
    const identity = { ...parent, runId: randomUUID() }
    const { agent } = await createRunRuntime(sessionId, config, embedding ?? undefined, true,
      undefined, modelId ?? undefined, undefined, 'background')
    try {
      const anchor = await db.transaction().execute(async tx => {
        const value = await admitSqliteBackgroundWake(tx, identity)
        if (value !== null && modelId) await saveRunModel(tx,identity,modelId,config)
        return value
      })
      if (anchor === null) {
        await agent.close()
        return false
      }
    } catch (error) {
      await agent.close()
      throw error
    }
    const wakeBinding = await readDesktopImDelivery(db, ownerId, sessionId, identity.runId).catch(() => null)
    let streamDisabled = !wakeBinding
    let streamOpened = false
    let handedOff = false
    let streamUncertain = false
    const release = wakeBinding ? openWakeStream(identity.runId, wakeBinding.event) : undefined
    const wakeStreamEventTypes = new Set([
      'token', 'text_end', 'tool_call', 'tool_done', 'round_end', 'final',
      'interaction_required', 'interaction_resolved', 'run_waiting', 'run_resumed', 'compaction',
    ])
    const done = (async () => {
      try {
        const sentPrompts = new Set<string>()
        for await (const event of agent.harness.start(identity)) {
          notify(sessionId, identity.runId)
          if (wakeBinding && wakeStreamEventTypes.has(event.type)
            && (event.type !== 'compaction' || event.payload.phase === 'started')) {
            const payload = event.payload as Record<string, unknown>
            const isTool = event.type === 'tool_call' || event.type === 'tool_done'
            const isFinal = event.type === 'final'
            const text = typeof payload.text === 'string' ? payload.text : undefined
            const status = typeof payload.status === 'string' ? payload.status : undefined
            const creditFailure = isFinal && status === 'failed' && payload.errorCode === 'insufficient_credits'
            if (isFinal && status === 'completed' && text?.trim()) {
              // 只有成功终态才有持久意图。增量已投递完毕，由同一个消费者发送并关闭流。
              handedOff = true
              release?.(streamUncertain ? 'unknown' : streamDisabled ? 'text' : 'stream')
              continue
            }
            const compactEvent = {
              id: event.id, identity: event.identity, sequence: event.sequence, round: event.round, type: event.type,
              payload: event.type === 'compaction'
                ? { phase: 'started' }
                : {
                    ...(!creditFailure && ['token', 'text_end', 'round_end', 'final'].includes(event.type) && text !== undefined ? { text } : {}),
                    ...((isFinal || isTool) && status !== undefined ? { status } : {}),
                    ...(creditFailure ? { errorCode: 'insufficient_credits' } : {}),
                    ...(isTool && typeof payload.toolCallId === 'string' ? { toolCallId: payload.toolCallId } : {}),
                    ...(isTool && typeof payload.name === 'string' ? { name: payload.name } : {}),
                  },
            }
            let outcome: 'accepted' | 'rejected' | 'unknown' | 'unavailable' = 'unavailable'
            if (!streamDisabled) {
              streamOpened = true
              const result = await hostRequest('agent.im.wakeStream', {
                ...wakeBinding.event, runId: identity.runId, sessionId, action: 'project', runEvent: compactEvent,
              }, AbortSignal.timeout(30_000)).catch(() => 'unknown' as const)
              if (result === 'accepted' || result === 'rejected' || result === 'unknown' || result === 'unavailable')
                outcome = result
              else outcome = 'unknown'
              if (outcome === 'unknown') streamUncertain = true
              if (outcome !== 'accepted') streamDisabled = true
            }
          }
          // 等待确认还有有效时限，继续走交互专用通道。
          if (event.type === 'interaction_required') {
            const key = String(event.payload.interactionId ?? event.payload.promptId ?? event.id)
            if (sentPrompts.has(key)) continue
            sentPrompts.add(key)
            const { prompt, options } = await issueWakePrompt(db, identity, secret, Boolean(deliverImSessionPrompt))
            if (prompt && prompt.kind === 'confirm' && deliverImSessionPrompt) {
              if (options.length) {
                const sent = await deliverImSessionPrompt(sessionId, identity.runId, {
                  prompt_id: prompt.id,
                  ...(prompt.title ? { title: prompt.title } : {}),
                  ...(prompt.body ? { body: prompt.body } : {}),
                  options,
                }).catch(() => false)
                if (sent) continue
              }
            }
            const lines = [prompt?.title || '请确认操作', prompt?.body].filter(Boolean).join('\n')
            await deliverImSessionText?.(sessionId, identity.runId,
              `${lines}\n\n请打开咕咕桌面端对应会话点击确认或取消。`).catch(() => {})
          }
        }
      } catch (error) {
        await settleStoppedSqliteAgentRun(db, databasePath, identity, undefined, error)
        throw error
      } finally {
        if (!handedOff) release?.('closed')
        if (!handedOff && wakeBinding && streamOpened) {
          await hostRequest('agent.im.wakeStream', {
            ...wakeBinding.event, runId: identity.runId, sessionId, action: 'close',
          }, AbortSignal.timeout(10_000)).catch(() => {})
        }
        try { await agent.close() }
        finally {
          await finishRun(sessionId, identity.runId)
        }
      }
    })()
    running.set(sessionId, { runId: identity.runId, cancel: () => agent.service.cancel(ownerId, sessionId), done })
    runTasks.add(done)
    void done.finally(() => runTasks.delete(done)).catch(() => {})
    return true
  }

  async function drainSessionDeliveries(signal: AbortSignal) {
    const rows = await pendingDeliveries()
    for (const row of rows) {
      signal.throwIfAborted()
      if (running.has(row.id) || responding.has(row.id)) continue
      const state = await admission.active(ownerId, row.id)
      if (!state || state.identity) continue
      const identity = { ownerId, sessionId: String(row.id), runId: row.run_id }
      const prepared = await (async () => {
        const pinned = await sessionSettings(db,'sqlite',ownerId,row.id)
        const modelId = pinned.modelId
        const selected = await hostRequest('agent.sessions.deliveryModel', modelId ? { modelId } : {}, signal) as { id: string; config: ProviderConfig }
        const embedding = await hostRequest('agent.memory.resolveEmbedding', {}, signal) as RagQueryEmbeddingSettings | null
        selected.config=withChatReasoning(selected.config,pinned.preferences[selected.id])
        return { selected, runtime: await createRunRuntime(row.id, selected.config, embedding ?? undefined, true, undefined, selected.id, undefined, 'inbox') }
      })().catch(() => null)
      if (!prepared) { signal.throwIfAborted(); continue }
      const { selected, runtime: { agent } } = prepared
      try {
        const admitted = await beginDelivery(identity, row, selected, databaseTime(nowUtc(), 'sqlite'), signal)
        if (!admitted) { await agent.close(); continue }
      } catch (error) { await agent.close(); throw error }
      const done = (async () => {
        try {
          for await (const _event of agent.harness.start(identity)) notify(row.id, row.run_id)
        } catch (error) {
          await settleStoppedSqliteAgentRun(db, databasePath, identity, undefined, error)
          throw error
        } finally {
          try { await agent.close() }
          finally {
            await finishRun(row.id, row.run_id)
          }
        }
      })()
      running.set(row.id, { runId: row.run_id, cancel: () => agent.service.cancel(ownerId, row.id), done })
      runTasks.add(done)
      void done.finally(() => runTasks.delete(done)).catch(() => {})
      notify(row.id, row.run_id)
    }
    return rows.length > 0
  }

  return {
    resumeCheckpoint, startBackgroundWake, drainSessionDeliveries, requeueUnstartedSessionDeliveries,
    async start(sessionId: number, text: string, clientId: string, config: ProviderConfig, embedding?: RagQueryEmbeddingSettings, interactive = false, modelId?: string,
      attachments: string[] = [], references: DesktopAgentChatReference[] = [], queueClaim?: { key: number; token: string }, locale?: string,
      groupSender?: DesktopGroupSender, resumePassiveMessage = false, quotedText?: string, agentSource?: DesktopAgentSource, confirmedPersistentGoal = false) {
      if (responding.has(sessionId)) throw new CoreError('busy', '会话已有运行中的任务')
      const active = await admission.active(ownerId, sessionId)
      if (active?.identity && running.has(sessionId)) throw new CoreError('busy', '会话已有运行中的任务')
      if (active?.identity) await settleClosedSqliteInteraction(db, databasePath, active.identity)
      const { agent } = await createRunRuntime(sessionId, config, embedding, interactive, undefined, modelId, locale,
        !groupSender && isDesktopChatMessage(clientId))
      try {
        const stream = await agent.service.start(ownerId, { session_id: sessionId, message: text,
          client_message_id: clientId, attachments, references, queueClaim, groupSender, resumePassiveMessage, quotedText, agentSource, confirmedPersistentGoal }, undefined)
        const iterator = stream[Symbol.asyncIterator]()
        const first = await iterator.next()
        if (first.done || typeof first.value.run_id !== 'string') throw new Error('运行确认缺失')
        const runId = first.value.run_id
        const done = (async () => {
          try {
            while (true) {
              const next = await iterator.next()
              if (next.done) break
            }
          }
          finally {
            try { await agent.close() }
            finally {
              await finishRun(sessionId, runId)
            }
          }
        })()
        runTasks.add(done)
        void done.finally(() => runTasks.delete(done)).catch(() => {})
        running.set(sessionId, { runId, cancel: () => agent.service.cancel(ownerId, sessionId), done })
        return first.value
      } catch (error) {
        await agent.close()
        throw error
      }
    },
    runModel,
    async respond(sessionId: number, runId: string, promptId: number, eventId: string,
      reply: { token: string; selectedOptionIds?: string[]; customAnswer?: string } | { text: string; questionIndex?: number } | { secrets: Record<string, string> | null } | null, config: ProviderConfig, embedding?: RagQueryEmbeddingSettings) {
      if (responding.has(sessionId)) throw new CoreError('busy', '正在提交交互回复')
      responding.add(sessionId)
      try {
        const identity = { ownerId, sessionId: String(sessionId), runId }
        const secret = await loadSqliteAgentRunSecret(db, databasePath)
        const deliveries = createSubagentDeliveryStore(db, secret, undefined, 'sqlite')
        const delegated = await deliveries.findWaitingInteraction(identity, promptId)
        if (delegated) {
          const store = createSqliteAgentRunStore<CanonicalRunContext>(db, secret, { async writeHistory() {} })
          const child = await store.read(delegated.identity)
          if (child?.status !== 'waiting' || child.pending?.id !== delegated.interactionId)
            throw new CoreError('conflict', '子运行交互已失效')
          const result = await consumeSqliteInteraction(db, delegated.identity, promptId, reply, eventId,
            { id: delegated.interactionId, version: child.version },
            reply && 'secrets' in reply ? createDesktopMcpCrypto(databasePath).encrypt : undefined,
            async tx => (await deliveries.findWaitingInteraction(identity, promptId, tx))?.interactionId === delegated.interactionId)
          notify(sessionId, runId, true)
          if (result.resolution) scheduleAdmittedRuns(secret)
          return { runId, awaitingText: result.awaitingText }
        }
        const active = running.get(sessionId)
        if (active && active.runId !== runId) throw new CoreError('conflict', '会话运行已变更')
        const { agent, checkpoint } = await createRunRuntime(sessionId, await resumeConfig(sessionId,runId,config), embedding, true, identity,
          await runModel(sessionId, runId) ?? undefined)
        try {
          if (checkpoint?.status !== 'waiting' || !checkpoint.pending)
            throw new CoreError('conflict', '运行没有等待回复的交互')
          const outcome = await consumeSqliteInteraction(db, identity, promptId, reply, eventId, {
            id: checkpoint.pending.id, version: checkpoint.version,
          }, reply && 'secrets' in reply ? createDesktopMcpCrypto(databasePath).encrypt : undefined)
          if (!outcome.resolution) {
            await agent.close()
            return { runId, awaitingText: true, nextQuestion:outcome.nextQuestion, replayed:outcome.replayed }
          }
          await active?.done
          const resolution = outcome.resolution
          const iterator = agent.harness.resume(identity, resolution)
          try {
            let event = await iterator.next()
            while (!event.done && event.value.type !== 'final' && !(event.value.type === 'interaction_resolved'
              && event.value.payload.interactionId === resolution.interactionId))
              event = await iterator.next()
            if (event.done) throw new CoreError('conflict', '交互运行无法恢复')
          } catch (error) {
            await iterator.return(undefined as never)
            throw error
          }
          const done = (async () => {
            try {
              for await (const _event of iterator) { /* 驱动运行继续提交事件。 */ }
            } catch (error) {
              await settleStoppedSqliteAgentRun(db, databasePath, identity, undefined, error)
              throw error
            } finally {
              try { await agent.close() }
              finally {
                await finishRun(sessionId, runId)
              }
            }
          })()
          running.set(sessionId, { runId, cancel: () => agent.service.cancel(ownerId, sessionId), done })
          runTasks.add(done)
          void done.finally(() => runTasks.delete(done)).catch(() => {})
          notify(sessionId, runId, true)
          return { runId, awaitingText: false }
        } catch (error) {
          await agent.close()
          if (error instanceof InteractionConsumeError || error instanceof InteractionTextError)
            throw new CoreError('conflict', error.message)
          throw error
        }
      } finally { responding.delete(sessionId) }
    },
    async notifyCancel(sessionId: number, runId: string) {
      const run = running.get(sessionId)
      if (run?.runId === runId) await run.cancel()
      const identity = { ownerId, sessionId: String(sessionId), runId }
      await cancelChildren(identity)
      if (await settleCancelledSqliteSubagentWait(db, databasePath, identity)
        || await settleClosedSqliteInteraction(db, databasePath, identity))
        notify(sessionId, runId)
      // 等待中的父运行不占执行位，会话被占用时改由唤醒路径退避后结算。
      else scheduleSubagentWake(identity)
    },
  }
}
