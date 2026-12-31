import type { TransferDelivery } from '../attachments/transfer.js'
import { historyCursor, historyMessage, invalidHistoryCursor, readHistoryCursor } from '@gugu/agent/sessions/history-page'
import { createHash } from 'node:crypto'
import { buildToolSummary, parseToolError, publicActivityToolName } from '../sessions/activity.js'
import type { RunIdentity } from '@gugu/agent/models'
import type { RunStore } from '@gugu/agent/ports'
import type { createAgentInbox } from './inbox.js'
import type { createSubagentDeliveryStore } from './delivery-store.js'
import type { DelegatedAgentInput } from '@gugu/agent/subagent/contracts'
import { delegatedTerminalOutcome } from '@gugu/agent/subagent/runner'
import { searcherDefinition } from '@gugu/agent/subagent/searcher/definition'
import { projectToolDisplayFields } from '@gugu/agent/sessions/tool-labels'
import { searcherModuleIds } from '@gugu/agent/subagent/searcher/context'

export class SubagentServiceError extends Error {
  constructor(readonly code: 'RUN_NOT_FOUND' | 'AGENT_NOT_FOUND' | 'AGENT_UNAVAILABLE' | 'RUN_TERMINAL' | 'SESSION_NOT_RESUMABLE' | 'WAIT_NOT_ALLOWED' | 'ROUND_NOT_FOUND' | 'INVALID_RESOURCE_REFS' | 'INVALID_CURSOR') {
    super({ RUN_NOT_FOUND: '子运行不存在', AGENT_NOT_FOUND: '子 Agent ID 无效，请使用目录中的 ID', AGENT_UNAVAILABLE: '子 Agent 当前不可用',
      INVALID_RESOURCE_REFS: 'resource_refs 未匹配到本轮已授权文件。请使用用户在本轮附带的文件引用键，不能用会话 ID、裸路径或目录代替。无需文件时省略此字段',
      INVALID_CURSOR: '子会话游标无效，请从第一页重新列出',
      SESSION_NOT_RESUMABLE: '子任务失败或已取消，无法从该轮续聊', WAIT_NOT_ALLOWED: '该任务仍在其他轮次执行，未授权跨轮等待',
      RUN_TERMINAL: '子运行已结束', ROUND_NOT_FOUND: '轮次不存在' }[code])
  }
}

function startInputKey(agentId: string, input: DelegatedAgentInput): string {
  const base = [agentId, input.task, input.resourceRefs ?? []]
  // 旧派单的缺省选项与显式 false 具有相同的幂等键。
  return JSON.stringify(input.allowBackgroundReport ? [...base, true] : base)
}

/** 父子通信只读写持久记录，执行归普通 Agent 调度。 */
export function createSubagentService(ports: {
  deliveries: Pick<ReturnType<typeof createSubagentDeliveryStore>, 'admit' | 'read' | 'childIdentity' | 'readLaunch' | 'pending'
    | 'resolveChildSession' | 'resolveWaitTarget' | 'list' | 'listChildSessions' | 'listChildRuns' | 'continueChildSession' | 'activeExecutions'>
  inbox: Pick<ReturnType<typeof createAgentInbox>, 'send' | 'pending'>
  childCheckpoints: Pick<RunStore<unknown>, 'read'>
  requestCancellation(identity: RunIdentity): Promise<void>
  schedule(): Promise<void>
  parentBinding(identity: RunIdentity): Promise<{ agentId: string; modelIdentity: string; modelId?: string; workspaceFingerprint?: string } | null>
  authorizeResources(identity: RunIdentity, refs: readonly string[]): Promise<boolean>
}) {
  async function binding(identity: RunIdentity) {
    const parent = await ports.parentBinding(identity)
    if (!parent || !searcherDefinition.allowedParentAgentIds.some(id => id === parent.agentId))
      throw new SubagentServiceError('AGENT_UNAVAILABLE')
    return parent
  }

  async function notifySchedule() {
    try { await ports.schedule() }
    catch { /* 派单已提交，普通调度可以重新扫描。 */ }
  }

  async function childCheckpoint(parent: RunIdentity, runId: string) {
    const identity = await ports.deliveries.childIdentity(parent, runId)
    return identity ? ports.childCheckpoints.read(identity) : null
  }

  function inspectStatus(saved: string, checkpoint: Awaited<ReturnType<typeof childCheckpoint>>, outcome = checkpoint ? delegatedTerminalOutcome(checkpoint) : null) {
    return outcome?.status ?? (checkpoint?.status === 'running' || checkpoint?.status === 'waiting' ? checkpoint.status : saved)
  }

  async function inspectionTarget(parent: RunIdentity, childId: string) {
    const current = await ports.deliveries.resolveChildSession(parent, childId)
    // 旧数据中不同子会话可能有相同短号，显式历史读取不能跳到另一个子会话。
    const local = current?.parent.runId === parent.runId ? null : await ports.deliveries.read(parent, childId)
    if (local && current) {
      const original = await ports.deliveries.childIdentity(parent, local.runId)
      const latest = await ports.deliveries.childIdentity(current.parent, current.delivery.runId)
      if (original?.sessionId !== latest?.sessionId) return { parent, delivery: local }
    }
    const target = current ?? (local ? { parent, delivery: local } : null)
    if (!target) throw new SubagentServiceError('RUN_NOT_FOUND')
    return target
  }

  const service = {
    async catalog(identity: RunIdentity) {
      try { await binding(identity) }
      catch (error) { if (error instanceof SubagentServiceError) return []; throw error }
      return [{ id: searcherDefinition.id, name: searcherDefinition.name, description: searcherDefinition.description }]
    },
    async spawn(parent: RunIdentity, callId: string, agentId: string, input: DelegatedAgentInput, signal: AbortSignal) {
      const bound = await binding(parent)
      if (agentId !== searcherDefinition.id && agentId !== 'searcher')
        throw new SubagentServiceError('AGENT_NOT_FOUND')
      if (!await ports.authorizeResources(parent, input.resourceRefs ?? []))
        throw new SubagentServiceError('INVALID_RESOURCE_REFS')
      signal.throwIfAborted()
      const admitted = await ports.deliveries.admit(parent, callId, startInputKey(searcherDefinition.id, input),
        { input, modelIdentity: bound.modelIdentity, ...(bound.modelId ? { modelId: bound.modelId } : {}), workspaceFingerprint: bound.workspaceFingerprint })
      if (admitted.status === 'queued' || admitted.status === 'running') await notifySchedule()
      return { action: 'spawn' as const, run: {
        childId: admitted.childId, runId: admitted.runId, agentId: searcherDefinition.id, status: admitted.status, updatedAt: admitted.updatedAt,
      } }
    },
    async send(parent: RunIdentity, callId: string, childId: string, message: string, signal: AbortSignal, files?: TransferDelivery) {
      const bound = await binding(parent)
      signal.throwIfAborted()
      const replay = await ports.inbox.send(parent, { childId }, callId, message, true, files)
      if (replay) return { action: 'send' as const, childId, agentId: searcherDefinition.id, ...replay }
      const current = await ports.deliveries.resolveChildSession(parent, childId)
      const prior = current && await ports.deliveries.readLaunch(current.parent, current.delivery.runId, true)
      if (current && (!prior || prior.workspaceFingerprint !== bound.workspaceFingerprint))
        throw new SubagentServiceError('AGENT_UNAVAILABLE')
      const resourceRefs = prior?.input.resourceRefs
      if (resourceRefs?.length && !await ports.authorizeResources(parent, resourceRefs))
        throw new SubagentServiceError('INVALID_RESOURCE_REFS')
      const next = await ports.deliveries.continueChildSession(parent, childId, callId, {
        modelIdentity: bound.modelIdentity, ...(bound.modelId ? { modelId: bound.modelId } : {}), workspaceFingerprint: bound.workspaceFingerprint,
        input: { task: message, ...(resourceRefs?.length && { resourceRefs }) },
      }, files, current?.delivery.runId)
      if (next) {
        await notifySchedule()
        return { action: 'send' as const, childId, agentId: searcherDefinition.id, started: true as const, run_id: next.runId, replayed: !next.created }
      }
      const saved = await ports.inbox.send(parent, { childId }, callId, message, false, files, current?.delivery.runId)
      if (!saved) {
        const delivery = (await ports.deliveries.resolveChildSession(parent, childId))?.delivery
          ?? await ports.deliveries.read(parent, childId)
        if (delivery?.status === 'failed' || delivery?.status === 'cancelled') throw new SubagentServiceError('SESSION_NOT_RESUMABLE')
        throw new SubagentServiceError(delivery?.outcome ? 'RUN_TERMINAL' : 'RUN_NOT_FOUND')
      }
      return { action: 'send' as const, childId, agentId: searcherDefinition.id, ...saved }
    },
    async sendToParent(child: RunIdentity, callId: string, message: string, signal: AbortSignal, files?: TransferDelivery) {
      signal.throwIfAborted()
      const saved = await ports.inbox.send(child, { parent: true }, callId, message, false, files)
      if (!saved) throw new SubagentServiceError('RUN_NOT_FOUND')
      return { action: 'send' as const, target: 'parent' as const, ...saved }
    },
    async waitInbox(identity: RunIdentity, signal: AbortSignal) {
      signal.throwIfAborted()
      const messages = await ports.inbox.pending(identity)
      const finals = await ports.deliveries.pending(identity)
      signal.throwIfAborted()
      return { messages: messages.map(({ id }) => id), finals: finals.map(({ childId, status, deliveryRunId }) => ({ childId, status, run_id: deliveryRunId })) }
    },
    async wait(parent: RunIdentity, childId: string, signal: AbortSignal, runId?: string) {
      await binding(parent)
      const saved = (await ports.deliveries.resolveWaitTarget(parent, childId, runId))?.delivery
      signal.throwIfAborted()
      if (!saved) {
        const current = await ports.deliveries.resolveChildSession(parent, childId)
        throw new SubagentServiceError(current && (!runId || current.delivery.runId === runId) ? 'WAIT_NOT_ALLOWED' : 'RUN_NOT_FOUND')
      }
      return { childId, agentId: searcherDefinition.id, status: saved.status, run_id: saved.runId,
        ...(saved.outcome && 'finalMessage' in saved.outcome && { finalMessage: saved.outcome.finalMessage }),
        ...(saved.outcome && 'reasonCode' in saved.outcome && { reasonCode: saved.outcome.reasonCode }) }
    },
    async cancel(parent: RunIdentity, childId: string, revision?:string, runId?:string) {
      await binding(parent)
      const target = revision === undefined && runId === undefined
        ? await ports.deliveries.resolveChildSession(parent, childId)
        : await inspectionTarget(parent, childId)
      if (!target) throw new SubagentServiceError('RUN_NOT_FOUND')
      const { delivery, parent: origin } = target
      if (runId !== undefined && delivery.runId !== runId) throw new SubagentServiceError('RUN_NOT_FOUND')
      if (revision!==undefined && revision!==String(delivery.updatedAt)) throw new SubagentServiceError('RUN_NOT_FOUND')
      if (delivery.outcome) return { childId, agentId: searcherDefinition.id, status: delivery.outcome.status }
      const execution = await ports.deliveries.childIdentity(origin, delivery.runId)
      if (!execution) throw new SubagentServiceError('AGENT_UNAVAILABLE')
      await ports.requestCancellation(execution)
      return { childId, agentId: searcherDefinition.id, status: 'cancelling' as const }
    },
    async history(parent: RunIdentity, childId: string, limit: number, cursor?: string, runId?: string) {
      await binding(parent)
      const { parent: origin, delivery } = await inspectionTarget(parent, childId)
      const scope = 'child-round:' + parent.sessionId + ':' + childId
      const before = readHistoryCursor(scope, cursor)
      if (cursor && !before) return invalidHistoryCursor
      const readLimit = Math.min(20, Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : 5))
      const allRuns = await ports.deliveries.listChildRuns(origin, childId, delivery.runId)
      const runs = runId ? allRuns.filter(run => run.runId === runId) : allRuns
      if (runId && !runs.length) {
        return {
          childId,
          run_id: runId,
          title: searcherDefinition.id,
          status: 'unknown' as const,
          stale: true,
          revision: String(delivery.updatedAt),
          rounds: [],
          has_more: false,
          next_cursor: null,
        }
      }
      let latestModel: { id: string; binding_id?: string; selection: 'inherited' } | undefined
      const allRounds: Array<{
        run_id: string
        round_id: null
        anchor_seq: number
        anchor_index: number
        model?: { id: string; binding_id?: string; selection: 'inherited' }
        messages: Record<string, unknown>[]
        tool_summary?: ReturnType<typeof buildToolSummary>
      }> = []
      for (const [index, run] of runs.entries()) {
        const checkpoint = await childCheckpoint(run.parent, run.runId)
        const launch = await ports.deliveries.readLaunch(run.parent, run.runId, true)
        const model = launch ? {
          id: launch.modelId || launch.modelIdentity,
          ...(launch.modelId ? { binding_id: launch.modelIdentity } : {}),
          selection: 'inherited' as const,
        } : undefined
        if (run.runId === delivery.runId) latestModel = model
        const display = checkpoint?.displayTimeline ?? []
        const saved = run.runId === delivery.runId ? delivery : await ports.deliveries.read(run.parent, childId, run.runId)
        const isTerminal = !['queued', 'running', 'waiting', 'stopping'].includes(saved?.status ?? '')
        const messages: Record<string, unknown>[] = []
        if (launch?.input.task) {
          messages.push(historyMessage('user', launch.input.task, {
            run_id: run.runId,
            ...(model ? { model } : {}),
            ...(launch.createdAt ? { created_at: launch.createdAt } : {}),
          }, 4000))
        }
        const toolItems: {
          id: string; name: string; status: string; startedMs: number; updatedMs: number
          elapsedMs?: number; error_code?: string; error_excerpt?: string
        }[] = []
        for (const item of display) {
          if (item.kind === 'assistant' && item.text?.trim()) {
            messages.push(historyMessage('assistant', item.text, { run_id: run.runId, ...(model ? { model } : {}), created_at: item.createdAt }, 4000))
          } else if (item.kind === 'tool') {
            const status = typeof item.toolStatus === 'string' ? item.toolStatus : 'unknown'
            const startedMs = Date.parse(item.toolStartedAt ?? item.createdAt)
            const updatedMs = Date.parse(item.updatedAt)
            const elapsedMs = typeof item.toolDurationMs === 'number' && Number.isFinite(item.toolDurationMs)
              ? Math.max(0, item.toolDurationMs) : undefined
            const err = status === 'error' || status === 'failed' ? parseToolError(item.toolResult) : {}
            toolItems.push({
              id: item.toolCallId || item.eventId,
              name: item.toolName ?? 'tool',
              status,
              startedMs,
              updatedMs,
              elapsedMs,
              ...err,
            })
          }
        }
        const outcome = saved?.outcome
        const final = outcome && 'finalMessage' in outcome ? outcome.finalMessage?.trim() : undefined
        if (final && !display.some(item => item.kind === 'assistant' && item.text?.trim() === final)) {
          messages.push(historyMessage('assistant', final, { run_id: run.runId, ...(model ? { model } : {}) }, 4000))
        }
        if (!messages.length && !toolItems.length) continue
        const toolSummary = buildToolSummary(toolItems, isTerminal)
        allRounds.push({
          run_id: run.runId,
          round_id: null,
          anchor_seq: index + 1,
          anchor_index: index,
          ...(model ? { model } : {}),
          messages,
          ...(toolSummary ? { tool_summary: toolSummary } : {}),
        })
      }
      const candidates = allRounds.filter(r => !before || r.anchor_index < before.time)
      const page = candidates.slice(-readLimit)
      const hasMore = candidates.length > readLimit
      const checkpoint = await childCheckpoint(origin, delivery.runId)
      return {
        childId,
        run_id: delivery.runId,
        title: searcherDefinition.id,
        status: inspectStatus(delivery.status, checkpoint, delivery.outcome ?? undefined),
        revision: String(delivery.updatedAt),
        ...(latestModel ? { model: latestModel } : {}),
        rounds: page.map(({ anchor_index: _anchorIndex, ...round }) => round),
        has_more: hasMore,
        next_cursor: hasMore && page.length ? historyCursor(scope, { time: page[0]!.anchor_index, key: page[0]!.run_id }) : null,
      }
    },
    async list(parent: RunIdentity, limit = 32, cursor?: string, includeCreators = false) {
      await binding(parent)
      const scope = createHash('sha256').update(JSON.stringify([parent.ownerId, parent.sessionId])).digest('hex').slice(0, 24)
      let after: { updatedAt: string; childId: string } | undefined
      if (cursor) {
        const [owner, childId, updatedAt, ...extra] = cursor.split('|')
        if (owner !== scope || !/^[0-9a-f]{8}$/.test(childId ?? '') || !updatedAt ||
            !Number.isFinite(Date.parse(updatedAt)) || extra.length) throw new SubagentServiceError('INVALID_CURSOR')
        after = { childId: childId!, updatedAt }
      }
      const runs = await ports.deliveries.listChildSessions(parent, limit + 1, after)
      const last = runs[limit - 1]
      const entries = await Promise.all(runs.slice(0, limit).map(async ({ parentRunId, runId, ...run }) => {
        const checkpoint = run.status === 'queued' || run.status === 'running'
          ? await childCheckpoint({ ...parent, runId: parentRunId }, runId) : null
        const launch = await ports.deliveries.readLaunch({ ...parent, runId: parentRunId }, runId, true)
        return { ...run, runId, status: inspectStatus(run.status, checkpoint), agentId: searcherDefinition.id,
          ...(launch ? { model: { id: launch.modelId || launch.modelIdentity, ...(launch.modelId ? { binding_id: launch.modelIdentity } : {}), selection: 'inherited' as const } } : {}) }
      }))
      return { view: 'list' as const, runs: entries,
        ...(includeCreators ? { creators: await service.catalog(parent) } : {}),
        next_cursor: last && runs.length > limit ? [scope, last.childId, last.updatedAt].join('|') : null }
    },
    async inspect(parent: RunIdentity, childId?: string, roundNumber?: number, lastRounds = 1, presentation = false) {
      if (childId === undefined) return service.list(parent)
      await binding(parent)
      const { parent: origin, delivery: saved } = await inspectionTarget(parent, childId)
      const checkpoint = await childCheckpoint(origin, saved.runId)
      const outcome = saved.outcome ?? (checkpoint ? delegatedTerminalOutcome(checkpoint) : null)
      const status = inspectStatus(saved.status, checkpoint, outcome)
      const finalMessage = presentation && outcome && 'finalMessage' in outcome
        ? outcome.finalMessage?.trim() : undefined
      const run = { childId, agentId: searcherDefinition.id, status, updatedAt: saved.updatedAt }
      const summarizeRound = (number: number) => {
        const current = number === checkpoint?.round
        const items = (checkpoint?.displayTimeline ?? []).filter(item => item.roundId === `${saved.runId}:${number}`)
        return {
          number,
          status: current ? outcome?.status ?? checkpoint?.status : 'completed',
          modelCall: { status: current && checkpoint?.phase === 'provider' ? 'running' : 'completed' },
          messages: items.filter(item => item.kind === 'assistant' && item.text && (!finalMessage || item.text.trim() !== finalMessage)).slice(-2)
            .map(item => item.text!.slice(0, 600)),
          toolCalls: items.filter(item => item.kind === 'tool' && item.toolName).slice(-8)
            .map(item => ({ ...(presentation ? projectToolDisplayFields(item) : { name: publicActivityToolName(item.toolName!) }),
              status: item.toolStatus ?? 'unknown',
              ...(item.toolDurationMs !== undefined ? { elapsedMs: item.toolDurationMs } : {}) })),
        }
      }
      if (roundNumber !== undefined) {
        if (!checkpoint || !Number.isSafeInteger(roundNumber) || roundNumber < 1 || roundNumber > checkpoint.round)
          throw new SubagentServiceError('ROUND_NOT_FOUND')
        return { view: 'round' as const, run, round: summarizeRound(roundNumber) }
      }
      const roundsUsed = checkpoint?.round ?? 0
      const count = Math.min(roundsUsed, lastRounds)
      const rounds = Array.from({ length: count }, (_, index) => summarizeRound(roundsUsed - count + index + 1))
      const launch = await ports.deliveries.readLaunch(origin, saved.runId, true)
      return { view: 'run' as const, run, rounds,
        ...(presentation ? { task: launch?.input.task, finalMessage } : {}),
        ...(checkpoint?.pending ? { waitingFor: checkpoint.pending.kind } : {}),
        ...(launch ? { model: { id: launch.modelId || launch.modelIdentity, ...(launch.modelId ? { binding_id: launch.modelIdentity } : {}), selection: 'inherited' } } : {}),
        context: { moduleIds: checkpoint?.context ? [...searcherModuleIds] : [], inputRefCount: launch?.input.resourceRefs?.length ?? 0 },
        budget: { roundsUsed: checkpoint?.round ?? 0, maxRounds: checkpoint ? checkpoint.maxRounds : null },
        ...(outcome ? { result: 'reasonCode' in outcome ? { status: outcome.status, reasonCode: outcome.reasonCode }
          : { status: outcome.status, ...(outcome.reportRef ? { reportRef: outcome.reportRef } : {}) } } : {}),
      }
    },
    async cancelChildren(parent: RunIdentity) {
      const executions = await ports.deliveries.activeExecutions(parent)
      const results = await Promise.allSettled(executions.map(execution => ports.requestCancellation(execution)))
      if (results.some(result => result.status === 'rejected')) throw new Error('子运行取消请求未全部提交')
    },
  }
  return {
    ...service,
    async inspectStatus(parent: RunIdentity, childId: string, forWait = false) {
      await binding(parent)
      const target = forWait ? await ports.deliveries.resolveWaitTarget(parent, childId) : await inspectionTarget(parent, childId)
      if (!target) throw new SubagentServiceError('WAIT_NOT_ALLOWED')
      const { parent: origin, delivery } = target
      const checkpoint = await childCheckpoint(origin, delivery.runId)
      const runStatus = inspectStatus(delivery.status, checkpoint, delivery.outcome ?? undefined)
      const pending = runStatus === 'waiting' ? checkpoint?.pending : null
      const kind = pending?.kind === 'question' ? 'question' : 'confirmation'
      const status = pending ? kind === 'question' ? 'waiting_input' : 'waiting_confirmation' : runStatus === 'waiting' ? 'running' : runStatus
      const terminal = ['completed', 'failed', 'cancelled', 'unknown'].includes(status)
      const round = checkpoint?.round ?? null
      const items = checkpoint?.displayTimeline ?? []
      const tools = items.filter(item => item.kind === 'tool' && item.roundId === `${delivery.runId}:${round}`)
        .map(item => {
          const name = publicActivityToolName(item.toolName ?? '')
          const observed = item.toolStatus ?? 'unknown'
          const live = ['running', 'waiting', 'queued'].includes(observed)
          const id = createHash('sha256').update(JSON.stringify([round, item.toolCallId ?? item.eventId])).digest('hex').slice(0, 24)
          return {
            id, name, label: name, status: terminal && live ? 'unknown' : observed,
            started_at: item.toolStartedAt ?? null,
            elapsed_ms: item.toolDurationMs ?? null,
          }
        })
      const active = tools.filter(tool => ['running', 'waiting', 'queued'].includes(tool.status))
        .sort((a, b) => (a.started_at ?? '').localeCompare(b.started_at ?? '') || a.id.localeCompare(b.id))
      const recent = tools.filter(tool => !active.includes(tool)).slice(-5).reverse()
      return {
        run: { childId, agentId: searcherDefinition.id, status, updatedAt: delivery.updatedAt },
        snapshot: {
          status, run_id: delivery.runId, round, revision: String(delivery.updatedAt), stale: status === 'unknown',
          phase: terminal ? 'idle' : pending ? 'waiting' : active.length ? 'tool'
            : checkpoint?.phase === 'provider' ? 'generating' : checkpoint?.phase === 'prepare' ? 'preparing' : 'unknown',
          pending_interaction: pending ? { kind, requires_owner: true } : null,
          coverage: checkpoint ? 'partial' : 'unavailable', active_count: active.length, truncated: active.length > 16,
          active_tools: active.slice(0, 16), recent_tools: recent,
        },
      }
    },
    async snapshot(parent: RunIdentity, childId: string) {
      try {
        const result = await service.inspect(parent, childId, undefined, 1, true)
        return result.view === 'run'
          ? { run: result.run, rounds: result.rounds, task: result.task, finalMessage: result.finalMessage }
          : null
      } catch (error) {
        if (error instanceof SubagentServiceError && ['RUN_NOT_FOUND', 'AGENT_UNAVAILABLE'].includes(error.code)) return null
        throw error
      }
    },
  }
}
