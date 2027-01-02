import { createHash } from 'node:crypto'
import type { RunEvent } from '@gugu/agent/models'
import { publicActivityToolName } from '@gugu/agent/sessions/activity'

export function activityRecord(event: RunEvent) {
  if (event.type !== 'tool_call' && event.type !== 'tool_done') return
  const { name, toolCallId, status } = event.payload
  if (typeof toolCallId !== 'string' || typeof name !== 'string') return
  const id = createHash('sha256')
    .update(JSON.stringify([event.round, toolCallId]))
    .digest('hex')
    .slice(0, 24)
  const state =
    event.type === 'tool_call'
      ? status === 'queued'
        ? 'queued'
        : 'running'
      : ['success', 'error', 'cancelled', 'waiting'].includes(String(status))
        ? String(status)
        : 'unknown'
  return {
    id,
    name: publicActivityToolName(name),
    state,
  }
}
