import { createAgentCompactionPort, createLazyAgentCompactionPort, type AgentCompactionOptions } from '../context/compaction-runtime.js'
import { collaborationDirectory } from '../tools/agents/directory.js'
import { createCanonicalRunner } from '../harness/create-harness.js'
import type { RunCheckpoint, PrepareContextInput, RunCapabilities } from '../models.js'
import type { DelegatedAgentLaunch, DelegatedAgentOutcome } from './contracts.js'

type RunnerOptions = Parameters<typeof createCanonicalRunner>[0]

export interface DelegatedAgentPreset {
  readonly agentId: string
  readonly toolNames: readonly string[]
  prepareContext(launch: DelegatedAgentLaunch, signal: AbortSignal): Promise<PrepareContextInput>
}

/** 从子 Run 已提交的 checkpoint 投影交付结果。 */
export function delegatedTerminalOutcome(state: Pick<RunCheckpoint<unknown>, 'status' | 'text' | 'errorCode' | 'childFollowups'>): DelegatedAgentOutcome | null {
  if (state.status === 'completed') {
    const answers = state.childFollowups?.flatMap(item => item.priorAnswer ? [item.priorAnswer] : []) ?? []
    return { status: 'completed', finalMessage: [...answers, state.text].filter(Boolean).join('\n\n') }
  }
  if (state.status === 'cancelled') return { status: 'cancelled', reasonCode: 'cancelled' }
  if (state.status === 'failed' || state.status === 'unknown')
    return { status: 'failed', reasonCode: state.errorCode ?? (state.status === 'unknown' ? 'provider_result_unknown' : 'incomplete_run') }
  return null
}

/** 由普通派单器驱动的子会话 Runner。 */
export function createDelegatedAgentHarness(preset: DelegatedAgentPreset, launch: DelegatedAgentLaunch, options: RunnerOptions & {
  summary?: Pick<AgentCompactionOptions, 'provider' | 'maxOutputTokens' | 'instruction'>
},
  onPrepared: (tools: readonly string[]) => void = () => {}) {
  const { identity } = launch
  const observation = options.runtime.observation
  const summary = options.summary
  function directory(capabilities?: RunCapabilities) {
    const allowed = new Set<string>([...preset.toolNames, 'shell', 'agent_message'])
    const selected = (capabilities?.tools ?? []).filter(tool => allowed.has(tool.name))
    if (capabilities?.collaborationGrants?.includes('parent')) selected.push({ name: 'agent_message', schema: { delegationAudience: 'child' } })
    return collaborationDirectory(selected)
  }
  return createCanonicalRunner({
    ...options,
    context: {
      ...options.context,
      compactionHistory: 'latest',
      // 恢复运行时也按当前授权重建摘要请求，禁止沿用父会话的提示词或工具目录。
      compaction: summary ? createLazyAgentCompactionPort(async signal => {
        const abort = signal ?? new AbortController().signal
        const loaded = await options.context.load(identity, abort)
        if ('kind' in loaded || !loaded.accessScopeHash || loaded.modelIdentity !== launch.modelIdentity) throw new Error('子会话压缩授权已失效')
        const input = await preset.prepareContext(launch, abort)
        return createAgentCompactionPort({
          ...summary, identity, modelIdentity: loaded.modelIdentity, stableSystem: input.systemPrompt ?? '',
          scope: loaded.accessScopeHash, scopeRevision: loaded.accessScopeHash, contextTokens: loaded.contextWindow,
          async loadTools() { return directory(loaded.capabilities).tools.map(tool => tool.schema) },
          digest: options.context.digest, nextId: options.context.nextId, diagnostic: error => { throw error },
        })
      }) : options.context.compaction,
      async load(candidate, signal) {
        if (candidate.ownerId !== identity.ownerId || candidate.runId !== identity.runId || candidate.sessionId !== identity.sessionId)
          throw new Error('子 Agent 运行身份不匹配')
        const loaded = await options.context.load(candidate, signal)
        if ('kind' in loaded) throw new Error('子 Agent 模型上下文不可用')
        if (loaded.modelIdentity !== launch.modelIdentity) throw new Error('子 Agent 模型绑定不匹配')
        const { tools, grants } = directory(loaded.capabilities)
        const input = await preset.prepareContext(launch, signal)
        if (launch.previousRunId) {
          const previous = await options.runtime.store.read({ ...identity, runId: launch.previousRunId })
          if (previous?.status !== 'completed' || !previous.context) throw new Error('子会话历史无法恢复')
          // 只恢复已消费的父指令和对应正文，跳过临时提醒、后台回执与附件授权。
          const followups = new Map(previous.childFollowups?.map(item => ['inbox:' + item.id, item.text]))
          const answered = new Set(previous.childFollowups?.filter(item => item.priorAnswer).map(item => 'round-' + (item.round - 1)))
          const entries = previous.context.prepared.area.entries.flatMap(entry => {
            if (entry.source === 'agent_followup' && entry.roundId && followups.has(entry.roundId))
              return [{ ...entry, message: { ...entry.message, content: '【Agent 消息】\n' + followups.get(entry.roundId) } }]
            if (entry.message.role === 'assistant' && entry.roundId && answered.has(entry.roundId)) return [entry]
            return entry.persistencePolicy !== 'request_only' && ['user', 'assistant', 'tool'].includes(entry.message.role) ? [entry] : []
          })
          const history = entries.map((entry, index) => ({
            ownerId: identity.ownerId, sessionId: identity.sessionId, id: String(index + 1),
            messageSeq: index + 1, role: entry.message.role,
            content: entry.message.content, contentJson: entry.message.content,
            roundId: entry.roundId, canonicalBatchId: entry.batchId, source: entry.source,
          }))
          if (previous.text && !(history.at(-1)?.role === 'assistant' && history.at(-1)?.content === previous.text)) {
            const sequence = history.length + 1
            history.push({
              ownerId: identity.ownerId, sessionId: identity.sessionId, id: String(sequence),
              messageSeq: sequence, role: 'assistant', content: previous.text, contentJson: previous.text,
              roundId: null, canonicalBatchId: null, source: 'restored_history',
            })
          }
          input.history = history
        }
        onPrepared(tools.map(tool => tool.name))
        return {
          modelIdentity: loaded.modelIdentity, contextWindow: loaded.contextWindow, accessScopeHash: loaded.accessScopeHash,
          input,
          capabilities: { toolNames: tools.map(tool => tool.name), tools, collaborationGrants:grants },
        }
      },
    },
    runPreparation: undefined,
    runtime: {
      ...options.runtime,
      observation: observation ? {
        record(event) {
          observation.record({
            ...event,
            attributes: {
              ...event.attributes,
              subagent_trace: {
                agent_id: preset.agentId,
                child_id: launch.childId,
                parent_session_id: launch.parent.sessionId,
                parent_run_id: launch.parent.runId,
              },
            },
          })
        },
      } : undefined,
      acceptsAgentInbox: true,
      subagentTerminalDelivery(checkpoint) {
        const outcome = delegatedTerminalOutcome(checkpoint)
        if (!outcome) return undefined
        return { parent: launch.parent, outcome }
      },
    },
  })
}
