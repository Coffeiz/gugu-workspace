import type { RunIdentity } from '../../models.js'
import { recordAgentObservation, type AgentObservationPort } from '../../observation.js'

type Milestone = 'run.finalization_started' | 'run.committed' | 'run.published' | 'run.publish_failed'
  | 'notification.decided' | 'notification.requested' | 'effects.claimed' | 'effects.settled'

/** 独立记录阶段边界，不延长模型跨度，不包含业务载荷。 */
export function observeMilestone(ports: { observation?: AgentObservationPort }, identity: RunIdentity, name: Milestone,
  attributes?: Readonly<{ version?: number; kind?: string; reason?: string; count?: number; age_ms?: number; attempt?: number; backoff_ms?: number }>) {
  if (!ports.observation) return
  const at = Date.now()
  const suffix = attributes?.attempt ? `:${attributes.kind}:${attributes.attempt}` : ''
  recordAgentObservation(ports.observation, {
    identity, name, kind: 'state', at, startedAt: at, endedAt: at, durationMs: 0,
    spanId: `${identity.runId}:phase:${name}${suffix}`, parentSpanId: identity.runId, attributes,
  })
}
