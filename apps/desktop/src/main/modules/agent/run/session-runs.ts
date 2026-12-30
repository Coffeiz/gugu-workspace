import {withChatReasoning} from '@gugu/model-gateway/providers'
import {sessionSettings} from '@gugu/core/host/sessions'
import { createSessionHistoryMaintenance } from '@gugu/core/agent-sessions'
import { desktopSessionDeliveryTarget, withdrawalPending } from '@gugu/core/host/sessions'
import { createHash, randomUUID } from 'node:crypto'
import { deriveInteractionActionToken } from '@gugu/core/host/sessions'
import { admitSqliteBackgroundWake, registerSqliteAgentRun } from '@gugu/core/host/run'
import type { createSqliteAgentAdmission, DesktopAgentSource, DesktopGroupSender } from '@gugu/core/host/run'
import type { DesktopAgentChatReference } from '@gugu/core/desktop'
import { createDesktopMcpCrypto } from '@gugu/core/host/tools'
import { consumeSqliteInteraction } from '@gugu/core/host/sessions'
import { InteractionConsumeError } from '@gugu/agent/interactions/consume-action'
import { InteractionTextError } from '@gugu/core/agent'
import { createSubagentDeliveryStore } from '@gugu/core/agent'
import { settleCancelledSqliteSubagentWait, settleClosedSqliteInteraction, settleStoppedSqliteAgentRun } from '@gugu/core/host/run'
import type { SqlDataRuntime } from '@gugu/core/data'
import type { ProviderConfig } from '@gugu/model-gateway/providers'
import type { RagQueryEmbeddingSettings } from '@gugu/core/agent/rag'
import type { CanonicalRunContext, RunCheckpoint, RunIdentity } from '@gugu/core/agent'
import type { createSqliteAgentRuntime } from '@gugu/core/agent'
import { createSqliteAgentRunStore, readDesktopImDelivery } from '@gugu/core/agent'
import { loadSqliteAgentRunSecret } from '@gugu/core/agent'
import { CoreError, dataContext } from '@gugu/core/contracts'
import { sql } from 'kysely'
import { databaseTime, nowUtc } from '@gugu/core/data'

export async function saveRunModel(tx:import('kysely').Kysely<import('@gugu/core/data').Database>,identity:{ownerId:string;sessionId:string;runId:string},id:string,config:ProviderConfig){
 const owner=dataContext(identity.ownerId).ownerId.replaceAll('-','')
 await sql`INSERT INTO desktop_agent_run_models(user_id,session_id,run_id,model_id)
   VALUES(${owner},${identity.sessionId},${identity.runId},${id})`.execute(tx)
 await sql`INSERT INTO desktop_run_reasoning(user_id,session_id,run_id,thinking,effort)
   VALUES(${owner},${identity.sessionId},${identity.runId},${config.thinking??null},${config.reasoning_effort??null})`.execute(tx)
}

export function createDesktopSessionRuns(options: {
  db: SqlDataRuntime['db']
  databasePath: string
  ownerId: string
  admission: ReturnType<typeof createSqliteAgentAdmission>
  running: Map<number, { runId: string; cancel(): Promise<unknown>; done: Promise<void> }>
  runTasks: Set<Promise<void>>
  createRunRuntime: (sessionId: number, config: ProviderConfig, embedding?: RagQueryEmbeddingSettings,
    interactive?: boolean, resumeIdentity?: RunIdentity, modelId?: string, locale?: string, desktopChat?: boolean) => Promise<{
    agent: ReturnType<typeof createSqliteAgentRuntime>
    checkpoint: RunCheckpoint<CanonicalRunContext> | null
    drainReflections: () => Promise<void>
  }>
  hostRequest: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
  reflectionModelIdentity: (config: ProviderConfig) => string
  isDesktopChatMessage: (clientId: string) => boolean
  scheduleAdmittedRuns: (secret: string) => void
  scheduleSubagentWake: (identity: RunIdentity) => void
  cancelChildren: (identity: RunIdentity) => Promise<void>
  notify: (sessionId: number, runId: string, interactionChanged?: true) => void
  deliverImSessionText?: (sessionId: number, runId: string, text: string) => Promise<void>
  deferredWakeFinals?: Set<string>
  deliverImSessionPrompt?: (sessionId: number, runId: string, prompt: {
    prompt_id: number; title?: string; body?: string; options: { id: string; label: string; token: string }[]
  }) => Promise<boolean>
}) {
  const { db, databasePath, ownerId, admission, running, runTasks, createRunRuntime, hostRequest,
    reflectionModelIdentity, isDesktopChatMessage, scheduleAdmittedRuns, scheduleSubagentWake, cancelChildren, notify,
    deliverImSessionText, deliverImSessionPrompt, deferredWakeFinals } = options
  const responding = new Set<number>()

  const history = createSessionHistoryMaintenance(db, 'sqlite')
  async function finishRun(sessionId: number, runId: string) {
    if (running.get(sessionId)?.runId === runId) running.delete(sessionId)
    notify(sessionId, runId)
    await history.afterSettled(ownerId, sessionId)
  }

  async function resumeConfig(sessionId:number,runId:string,config:ProviderConfig):Promise<ProviderConfig>{
    const owner=dataContext(ownerId).ownerId.replaceAll('-','')
    const {rows:[saved]}=await sql<{thinking:string|null;effort:string|null}>`SELECT thinking,effort FROM desktop_run_reasoning WHERE user_id=${owner} AND session_id=${sessionId} AND run_id=${runId}`.execute(db)
    return saved?{...config,thinking:saved.thinking,reasoning_effort:saved.effort??undefined}:config
  }

  async function runModel(sessionId: number, runId: string) {
    const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
    const { rows: [row] } = await sql<{ model_id: string }>`SELECT model_id FROM desktop_agent_run_models
      WHERE user_id=${owner} AND session_id=${sessionId} AND run_id=${runId}`.execute(db)
    return row?.model_id ?? null
  }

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
    const { agent, drainReflections } = await createRunRuntime(sessionId, config, embedding ?? undefined, true, identity, modelId ?? undefined)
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
        await drainReflections()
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
    const { agent, drainReflections } = await createRunRuntime(sessionId, config, embedding ?? undefined, true,
      undefined, modelId ?? undefined, undefined, true)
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
    if (wakeBinding && deferredWakeFinals) deferredWakeFinals.add(identity.runId)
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
              }, AbortSignal.timeout(30_000)).catch(() => 'unavailable' as const)
              if (result === 'accepted' || result === 'rejected' || result === 'unknown' || result === 'unavailable')
                outcome = result
              if (outcome === 'unavailable' || outcome === 'rejected') streamDisabled = true
            }
            const streamedFinal = outcome === 'accepted' || outcome === 'unknown'
            if (isFinal && !streamedFinal && status === 'completed' && text?.trim()) {
              await deliverImSessionText?.(sessionId, identity.runId, text)
            }
          }
          // 正文由流式通道或回退的终结钩子投递，工具轮次结束不能重复发送。
          if (event.type === 'interaction_required') {
            const key = String(event.payload.interactionId ?? event.payload.promptId ?? event.id)
            if (sentPrompts.has(key)) continue
            sentPrompts.add(key)
            const ownerKey = dataContext(ownerId).ownerId.replaceAll('-', '')
            const { rows: [prompt] } = await sql<{ id: number; kind: string; title: string | null; body: string | null }>`
              SELECT p.id,p.kind,p.title,p.body FROM agent_interaction_bindings b
              JOIN interaction_prompts p ON p.id=b.prompt_id AND p.user_id=b.user_id AND p.session_id=b.session_id
              WHERE b.user_id=${ownerKey} AND b.session_id=${sessionId} AND b.run_id=${identity.runId}
                AND p.status='active' ORDER BY p.id DESC LIMIT 1`.execute(db)
            if (prompt && prompt.kind === 'confirm' && deliverImSessionPrompt) {
              const { rows: actions } = await sql<{ id: number; option_id: string }>`
                SELECT id,option_id FROM interaction_actions
                WHERE prompt_id=${prompt.id} AND status='pending' AND option_id IN ('confirm','cancel')
                  AND action_type=option_id ORDER BY id`.execute(db)
              const options: { id: string; label: string; token: string }[] = []
              for (const action of actions) {
                const token = deriveInteractionActionToken(ownerId, prompt.id, action.id, secret)
                const hash = createHash('sha256').update(token).digest('hex')
                const updated = await sql`UPDATE interaction_actions SET token_hash=${hash}
                  WHERE id=${action.id} AND prompt_id=${prompt.id} AND status='pending'
                    AND julianday(expires_at)>julianday('now') RETURNING id`.execute(db)
                if (updated.rows.length)
                  options.push({ id: action.option_id, label: action.option_id === 'confirm' ? '允许一次' : '取消', token })
              }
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
            void deliverImSessionText?.(sessionId, identity.runId,
              `${lines}\n\n请打开咕咕桌面端对应会话点击确认或取消。`)
          }
        }
        await drainReflections()
      } catch (error) {
        await settleStoppedSqliteAgentRun(db, databasePath, identity, undefined, error)
        throw error
      } finally {
        if (wakeBinding && streamOpened) {
          await hostRequest('agent.im.wakeStream', {
            ...wakeBinding.event, runId: identity.runId, sessionId, action: 'close',
          }, AbortSignal.timeout(10_000)).catch(() => {})
        }
        deferredWakeFinals?.delete(identity.runId)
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

  async function requeueUnstartedSessionDeliveries() {
    const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
    // 独占恢复时，只重新入队尚未建立检查点的投递。已启动的运行由常规恢复处理。
    await db.transaction().execute(async tx => {
      const { rows } = await sql<{ target_session_id: number; target_run_id: string }>`
        UPDATE agent_inbox_deliveries AS r SET dispatch='queued'
        WHERE r.dispatch='started'
          AND EXISTS (SELECT 1 FROM agent_sessions s WHERE s.user_id=${owner}
            AND s.id=r.target_session_id AND s.active_run_id=r.target_run_id)
          AND NOT EXISTS (SELECT 1 FROM agent_run_checkpoints c WHERE c.user_id=${owner}
            AND c.session_id=r.target_session_id AND c.run_id=r.target_run_id)
          AND NOT EXISTS (SELECT 1 FROM agent_run_controls c WHERE c.user_id=${owner}
            AND c.session_id=r.target_session_id AND c.run_id=r.target_run_id AND c.cancel_requested=1)
        RETURNING target_session_id,target_run_id`.execute(tx)
      for (const row of rows) {
        await sql`DELETE FROM agent_run_admissions WHERE user_id=${owner}
          AND session_id=${row.target_session_id} AND run_id=${row.target_run_id}`.execute(tx)
        await sql`UPDATE agent_sessions SET active_run_id=NULL,execution_state='idle' WHERE user_id=${owner}
          AND id=${row.target_session_id} AND active_run_id=${row.target_run_id}`.execute(tx)
      }
    })
  }

  async function drainSessionDeliveries(signal: AbortSignal) {
    const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
    const { rows } = await sql<{ id: number; run_id: string; message_id: number; seq: number }>`
      SELECT s.id,r.target_run_id AS run_id,m.id AS message_id,m.message_seq AS seq
      FROM agent_inbox_deliveries r LEFT JOIN agent_sessions src ON src.id=r.session_id
      JOIN agent_sessions s ON s.id=r.target_session_id AND s.user_id=${owner}
      JOIN agent_messages m ON m.id=r.message_id AND m.session_id=s.id AND m.origin='agent'
      WHERE r.dispatch='queued' AND coalesce(src.user_id,r.native_owner)=${owner} AND ${desktopSessionDeliveryTarget}
        AND NOT EXISTS (SELECT 1 FROM agent_inbox_deliveries earlier
          WHERE earlier.target_session_id=s.id AND earlier.dispatch='queued' AND earlier.message_id<r.message_id)
      ORDER BY m.id LIMIT 64`.execute(db)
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
        return { selected, runtime: await createRunRuntime(row.id, selected.config, embedding ?? undefined, true, undefined, selected.id, undefined, true) }
      })().catch(() => null)
      if (!prepared) { signal.throwIfAborted(); continue }
      const { selected, runtime: { agent, drainReflections } } = prepared
      try {
        const admitted = await db.transaction().execute(async tx => {
          signal.throwIfAborted()
          const lock = await sql`UPDATE agent_sessions AS s SET execution_state=execution_state
            WHERE id=${row.id} AND user_id=${owner} AND execution_state='idle' AND active_run_id IS NULL
              AND ${desktopSessionDeliveryTarget} RETURNING id`.execute(tx)
          if (!lock.rows.length || await withdrawalPending(tx, owner, row.id, row.run_id)) return false
          const receipt = await sql`UPDATE agent_inbox_deliveries SET dispatch='started'
            WHERE target_session_id=${row.id} AND target_run_id=${row.run_id} AND dispatch='queued'
            RETURNING message_id`.execute(tx)
          if (!receipt.rows.length) return false
          await registerSqliteAgentRun(tx, identity, row.message_id, row.seq, databaseTime(nowUtc(), 'sqlite'))
          await saveRunModel(tx,identity,selected.id,selected.config)
          return true
        })
        if (!admitted) { await agent.close(); continue }
      } catch (error) { await agent.close(); throw error }
      const done = (async () => {
        try {
          for await (const _event of agent.harness.start(identity)) notify(row.id, row.run_id)
          await drainReflections()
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
      const { agent, drainReflections } = await createRunRuntime(sessionId, config, embedding, interactive, undefined, modelId, locale,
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
              if (next.value.type === 'final') {
                try { await drainReflections() }
                catch { /* 反思失败不能改变已经完成的主回答。 */ }
              }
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
        const { agent, checkpoint, drainReflections } = await createRunRuntime(sessionId, await resumeConfig(sessionId,runId,config), embedding, true, identity,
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
              try { await drainReflections() }
              catch { /* 反思失败不能改变已经完成的主回答。 */ }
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
