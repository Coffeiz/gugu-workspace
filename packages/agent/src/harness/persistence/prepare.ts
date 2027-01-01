import { resolveCompletion } from '../lifecycle/completion.js'
import { decideRunNotification } from '../notifications/policy.js'
import { collaborationEventName } from '../../tools/agents/directory.js'
import type { CommitPlan } from './contracts.js'
import type { DisplayItem, Lease, RunCheckpoint } from '../../models.js'
import { portableSnapshot } from '../../context/history/canonical-history.js'
import type { AgentRunnerPorts, RunCoordination } from '../../ports.js'
import { describeShellActivity } from '../../shell-activity.js'
import { assertRunCheckpoint, assertRunTransition, terminalRunStates } from '../lifecycle/transition.js'
import { sealDisplayTimeline, updateDisplayItem } from '../events/display-timeline.js'
import { projectPersistentToolInput } from '../execution/tool-projection.js'

export function artifactFiles(artifact: ReturnType<typeof portableSnapshot>) {
  if (artifact && typeof artifact === 'object' && !Array.isArray(artifact) && 'kind' in artifact
    && (artifact.kind === 'generated_images' || artifact.kind === 'prepared_files') && 'files' in artifact && Array.isArray(artifact.files))
    return artifact.files
  return null
}

/** 时间和展示规则由调用方给定，生成计划不读写存储，也不发出任何事件。 */
export function prepareCommitPlan<C>(
  state: RunCheckpoint<C>, lease: Lease, now: string,
  ports: Pick<AgentRunnerPorts<C>, 'context' | 'toolLabelOverride' | 'subagentTerminalDelivery' | 'runOrigin' | 'replyRoute'>,
  args: Parameters<RunCoordination<C>['commit']>,
): CommitPlan<C> {
  const { identity } = state
  const [patch, type, payload = {}, history = null, interactionReceipt = null, subagentFinalIds, inboxMessageIds, steeredInputKeys] = args
  let displayTimeline = patch.displayTimeline ?? state.displayTimeline
  const roundId = `${identity.runId}:${patch.round ?? state.round}`
  let changed
  let displayTextOffset: number | undefined
  let artifactDisplay
  let sealedTools: readonly DisplayItem[] = []
  if (type === 'compaction' && payload.phase === 'completed' && payload.applied === true) {
    displayTimeline = updateDisplayItem(displayTimeline, { kind: 'context_compacted', runId: identity.runId, roundId },
      { anchorMessageId: state.anchorMessageId, now })
    changed = displayTimeline.at(-1)
  }
  if (type === 'token' || type === 'round_end') {
    const active = [...displayTimeline].reverse().find((item) => item.kind === 'assistant' && item.runId === identity.runId && item.roundId === roundId)
    const text = type === 'token' ? (active?.text ?? '') + String(payload.text ?? '') : String(payload.text ?? '')
    if (text) {
      if (type === 'token') displayTextOffset = active?.text?.length ?? 0
      displayTimeline = updateDisplayItem(displayTimeline, { kind: 'assistant', runId: identity.runId, roundId, ...(active ? { eventId: active.eventId } : {}), text }, { anchorMessageId: state.anchorMessageId, now })
      changed = active ? displayTimeline.find((item) => item.eventId === active.eventId) : displayTimeline.at(-1)
    }
  }
  else if (type === 'tool_call' || type === 'tool_done' || type === 'interaction_required') {
    const toolCallId = String(payload.toolCallId ?? '')
    const priorCall = state.calls.find(call => call.id === toolCallId)
    const toolName = typeof payload.name === 'string' ? collaborationEventName(payload.name, priorCall?.input) : undefined
    const toolInput = type === 'tool_call' && priorCall && !priorCall.parseError
      ? projectPersistentToolInput(priorCall.input, priorCall.name) : undefined
    const matches = (item: DisplayItem) => item.kind === 'tool' && item.runId === identity.runId
      && item.roundId === roundId && item.toolCallId === toolCallId
    const previous = displayTimeline.find(matches)
    const toolLabelOverride = toolName && !previous ? ports.toolLabelOverride?.(toolName) : undefined
    const shellActivity = (toolName ?? previous?.toolName) === 'shell'
      ? describeShellActivity(toolInput ?? previous?.toolInput, payload.result ?? previous?.toolResult) : undefined
    displayTimeline = updateDisplayItem(displayTimeline, {
      kind: 'tool', runId: identity.runId, roundId, toolCallId,
      ...(toolName ? { toolName } : {}),
      ...(toolLabelOverride ? { toolLabelOverride } : {}),
      ...(shellActivity ? { shellActivity } : {}),
      toolStatus: type === 'interaction_required' ? 'waiting' : String(payload.status ?? 'running'),
      ...(toolInput === undefined ? {} : { toolInput }),
      ...(payload.result === undefined ? {} : { toolResult: payload.result }),
    }, { anchorMessageId: state.anchorMessageId, now })
    changed = displayTimeline.find(matches)
  }
  else if (type === 'final') {
    const incomplete = patch.status === 'failed' || patch.status === 'unknown'
    const sealed = sealDisplayTimeline(displayTimeline, now, incomplete)
    sealedTools = sealed.filter((item, index) => item !== displayTimeline[index])
    displayTimeline = sealed
  }
  if (type === 'tool_done' && payload.artifact !== undefined) {
    const artifact = portableSnapshot(payload.artifact)
    const buttons = artifact !== null && typeof artifact === 'object' && !Array.isArray(artifact) && 'kind' in artifact && artifact.kind === 'link_buttons'
    const cards = artifact && typeof artifact === 'object' && !Array.isArray(artifact) && 'kind' in artifact
      && artifact.kind === 'object_cards' && 'cards' in artifact && Array.isArray(artifact.cards) ? artifact.cards : null
    // 已校验的文件库动作直接写入展示事件，文件名不再经过 Markdown。
    const libraryFiles = cards?.flatMap(card => {
      if (!card || typeof card !== 'object' || !('name' in card) || typeof card.name !== 'string'
        || !('referenceId' in card) || typeof card.referenceId !== 'string'
        || !('kind' in card) || (card.kind !== 'file' && card.kind !== 'folder')) return []
      return [{ kind: 'library_' + card.kind, name: card.name, referenceId: card.referenceId, sourceCallId: payload.toolCallId }]
    })
    const displayFiles = artifactFiles(artifact)
    displayTimeline = updateDisplayItem(displayTimeline, { kind: 'assistant', runId: identity.runId, roundId, text: '',
      ...(libraryFiles ? { files: libraryFiles } : buttons ? { linkButtons: artifact } : { files: displayFiles ?? [artifact] }),
      ...(displayFiles && artifact && typeof artifact === 'object' && 'kind' in artifact && artifact.kind === 'generated_images' && typeof payload.toolCallId === 'string' ? { generatedImageToolCallId: payload.toolCallId } : {}),
    }, { anchorMessageId: state.anchorMessageId, now })
    artifactDisplay = displayTimeline.at(-1)
  }
  const next = {
    ...state,
    ...patch,
    displayTimeline,
    identity,
    version: state.version + 1,
    sequence: state.sequence + (type ? 1 : 0),
  }
  assertRunCheckpoint(identity, next)
  assertRunTransition(state.status, next.status)
  if (next.context !== null)
    ports.context.assertIdentity(identity, next.context)
  const notification = type === 'final'
    ? decideRunNotification(resolveCompletion({ type, identity, payload }, history?.outcome, ports.runOrigin), ports.replyRoute, 'live')
    : undefined
  const event = type ? Object.freeze({
    id: `${identity.runId}:${next.sequence}`,
    identity,
    sequence: next.sequence,
    round: next.round,
    type,
    payload: Object.freeze({ ...payload, ...(notification ? { notification: notification.kind } : {}), ...(changed?.kind === 'tool' && changed.toolName && payload.name ? { name: changed.toolName } : {}), ...(changed ? { display: changed } : {}), ...(artifactDisplay ? { artifactDisplay } : {}),
      ...(next.persistentUntil && (type === 'tool_call' || type === 'interaction_required')
        ? { persistentUntil: next.persistentUntil } : {}),
      ...(sealedTools.length ? { sealedTools } : {}) }),
  }) : null
  const subagentTerminalDelivery = terminalRunStates.has(next.status) ? ports.subagentTerminalDelivery?.(next) : undefined
  return { identity, expectedVersion: state.version, lease, checkpoint: next,
    reuseCheckpointContext: !('context' in patch), displayTextOffset,
    ...(notification ? { notification } : {}),
    events: event ? [event] : [], history, interactionReceipt, ...(subagentFinalIds?.length ? { subagentFinalIds } : {}),
    ...(inboxMessageIds?.length ? { inboxMessageIds } : {}),
    ...(steeredInputKeys?.length ? { steeredInputKeys } : {}),
    ...(subagentTerminalDelivery ? { subagentTerminalDelivery } : {}),
    ...(patch.agentInboxWaiting !== undefined ? { agentInboxWaiting: patch.agentInboxWaiting } : {}),
    ...(patch.subagentWaitChildId !== undefined ? { subagentWaitChildId: patch.subagentWaitChildId } : {}) }
}
