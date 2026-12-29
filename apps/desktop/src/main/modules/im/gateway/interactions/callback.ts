import { createHash } from 'node:crypto'
import { submitImChoice, matchesImInteractionScope, readImReceivedInteraction, type ImConnectionIdentity } from '@gugu/gateway'
import type { IpcHost } from '../../../../adapters/ipc/types.js'
import type { createDesktopAgentModelService } from '../../../agent/model.js'

export function createDesktopImCallback(host: IpcHost, model: Pick<ReturnType<typeof createDesktopAgentModelService>, 'resolveRunModel'>) {
  return async (connection: ImConnectionIdentity, connectionId: string, userId: string,
    data: Record<string, unknown>, authorize: () => Promise<boolean>, groupId?: string): Promise<{ accepted: boolean; awaitingText?: boolean }> => {
    const event = readImReceivedInteraction(connection, connection.platform, data)
    const action = event.action
    if ((!action.messageId && connection.platform !== 'qq') || !matchesImInteractionScope(event, {
      ...connection, chatType: groupId ? 'group' : 'c2c', chatId: groupId ?? null, platformUserId: userId,
    }) || !await authorize()) return { accepted: false }
    const target = await host.request<{ sessionId: number; runId: string } | null>('im.inbox.prompt', {
      action: 'lookup', platform: connection.platform, connectionId, promptId: action.promptId, messageId: action.messageId,
      ...(typeof action.token === 'string' && action.token ? { token: action.token } : {}),
      ...(groupId ? { initiator: action.operator } : {}),
    })
    if (!target) return { accepted: false }
    const eventId = createHash('sha256').update(JSON.stringify([connectionId, action.eventId])).digest('hex')
    if (!groupId && await host.request<boolean>('im.inbox.prompt', {
      action: 'start-private-secret', platform: connection.platform, connectionId,
      promptId: action.promptId, token: action.token, eventKey: eventId,
    })) return { accepted: true, awaitingText: true }
    const { sessionId: id, runId } = target
    const modelId = await host.request<string | null>('agent.sessions.runModel', { id, runId })
    const config = await model.resolveRunModel(modelId ?? undefined)
    const outcome = await submitImChoice({ sessionId: id, promptId: action.promptId }, authorize, async () => {
      const result = await host.request<{ runId: string; awaitingText: boolean; replayed?: boolean }>(
        'agent.sessions.respond', { id, runId, eventId, promptId: action.promptId, token: action.token, model: config })
      const valid = result?.runId === runId && typeof result.awaitingText === 'boolean'
      return { session_id: id, prompt_id: action.promptId, duplicate: result?.replayed,
        result: { status: !valid ? 'error' : result.awaitingText ? 'awaiting_text' : 'selected' } }
    })
    return { accepted: !!outcome?.accepted, awaitingText: !!outcome?.awaitingText && !outcome.replayed }
  }
}
