import type { Lease, RunCheckpoint, RunEvent, RunIdentity } from '../../models.js'
import { AgentRunError, RunStoreRejected } from '../../models.js'
import type { AgentRunnerPorts, RunCoordination } from '../../ports.js'
import { recordAgentObservation } from '../../observation.js'
import type { createRunnerObservation } from '../observation/lifecycle.js'
import { observeMilestone } from '../observation/milestones.js'
import { commitReceipt } from '../lifecycle/completion.js'
import { prepareCommitPlan } from './prepare.js'

/** 仅在持久化成功后推进内存版本，提交结果未知时禁止再次终结。 */
export function createRunCommit<C>(
  ports: AgentRunnerPorts<C>, identity: RunIdentity, controller: AbortController,
  observation: ReturnType<typeof createRunnerObservation<C>>,
  publish: (event: RunEvent, signal?: AbortSignal) => Promise<boolean>,
  current: () => { state?: RunCheckpoint<C>; lease: Lease | null },
  accept: (next: RunCheckpoint<C>) => void, uncertain: () => void,
) {
  const { observedAt } = observation
  const startedAt = observedAt()
  return async function commit(...args: Parameters<RunCoordination<C>['commit']>): Promise<RunEvent | null> {
    const [patch, type] = args
    const { state, lease } = current()
    if (!state || !lease)
      throw new AgentRunError('invalid_state', '运行尚未建立')
    try {
      if (!ports.store.validatesLeaseOnCommit) await ports.leases.assert(identity, lease)
    }
    catch (error) {
      try { ports.diagnose('run_failed', { identity, phase: state.phase, error }) }
      catch { /* 诊断失败不能改变租约判定。 */ }
      if (error instanceof AgentRunError && error.code === 'lease_lost') throw error
      throw new AgentRunError('persistence_unknown', '无法确认运行租约，请重新查询状态', { cause: error })
    }
    const plan = prepareCommitPlan(state, lease, ports.clock.now(), ports, args)
    const { checkpoint: next, history } = plan
    const event = plan.events[0] ?? null
    const timing = type === 'final' ? observation.finalCommit(identity, next.round) : undefined
    try {
      await ports.store.commit(timing ? { ...plan, markFinalStage: timing.mark } : plan)
    }
    catch (error) {
      timing?.finish('error')
      try { ports.diagnose('run_failed', { identity, phase: next.phase, error }) }
      catch { /* 持久化故障仍按原错误退出。 */ }
      if (error instanceof RunStoreRejected) {
        controller.abort()
        throw error
      }
      // 提交可能已完成；不得随后再次 finalization 或重放调用来掩盖未知结果。
      uncertain()
      controller.abort()
      throw new AgentRunError('persistence_unknown', '运行提交结果未知，请重新查询状态', { cause: error })
    }
    timing?.finish('success')
    const receipt = event?.type === 'final'
      ? commitReceipt(next, event, history?.outcome, ports.runOrigin, startedAt, observedAt()) : null
    if (receipt) observeMilestone(ports, identity, 'run.committed', { version: receipt.version })
    const previousContext = state.context
    accept(next)
    if (ports.observation && patch.context !== undefined && patch.context !== null && patch.context !== previousContext) {
      const snapshot = ports.observationSnapshot?.(patch.context)
      if (snapshot !== undefined) recordAgentObservation(ports.observation, {
        identity, kind: 'context', name: 'Canonical context snapshot', at: observedAt(), round: next.round,
        spanId: `${identity.runId}:context:${next.version}`, parentSpanId: identity.runId,
        status: 'success', output: snapshot,
      })
    }
    if (event) observation.observeEvent(event)
    if (receipt && plan.notification) {
      const candidate = plan.notification
      observeMilestone(ports, identity, 'notification.decided', { kind: candidate.kind, reason: candidate.reason })
      if (candidate.kind === 'reply' && ports.onReplyCommitted) {
        try {
          ports.onReplyCommitted(identity)
          observeMilestone(ports, identity, 'notification.requested')
        }
        catch {
          try { ports.diagnose('publish_failed') } catch { /* 完成提醒失败不能阻断终态发布。 */ }
        }
      }
    }
    if (event) {
      const published = await publish(event, controller.signal)
      if (receipt) observeMilestone(ports, identity, published ? 'run.published' : 'run.publish_failed')
    }
    return event
  }
}
