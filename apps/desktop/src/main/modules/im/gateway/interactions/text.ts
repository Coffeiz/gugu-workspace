import { handleImTextChoice, isImConfirmationInput, type ImChoiceReply, readImAddressedCommand, createImTextChoiceConsumer, type ImReceivedMessage } from '@gugu/gateway'
import type { IpcHost } from '../../../../adapters/ipc/types.js'
import type { createDesktopAgentModelService } from '../../../agent/model.js'

type ConfirmationCard = {
  promptId: number; sessionId: number; runId: string; options: string[]; available: string[]
} | { replayed: true } | { ambiguous: true } | { unavailable: true }

export type DesktopImTextConsumer = (
  event: ImReceivedMessage, connectionId: string, eventKey: string,
  authorize: () => Promise<boolean>, signal: AbortSignal, reply?: ImChoiceReply,
) => ReturnType<typeof consumeDesktopImText>

export async function consumeDesktopImText(host: IpcHost,
  model: Pick<ReturnType<typeof createDesktopAgentModelService>, 'resolveRunModel'>,
  event: ImReceivedMessage, connectionId: string, eventKey: string, authorize: () => Promise<boolean>,
  signal = new AbortController().signal, reply?: ImChoiceReply) {
  // 引用只提供上下文，决定必须来自发件人本次输入的正文。
  const { semantic } = readImAddressedCommand(event)
  const scope = { ...event.scope, eventId: eventKey, botMentioned: event.botMentioned || event.qqAtEventOnly === true }
  const binding = { platform: scope.platform, connectionId,
    ...(scope.chatType === 'group' ? { initiator: scope.platformUserId } : {}) }
  const consume = createImTextChoiceConsumer({
    async find(scope) {
      if (isImConfirmationInput(scope, semantic)) {
        if (signal.aborted || !await authorize()) return { unavailable: true }
        const card = await host.request<ConfirmationCard | null>('im.inbox.prompt',
          { action: 'confirmation-options', eventKey, ...binding })
        if (card && !('promptId' in card)) return card
        if (card) return [{ scope, promptId: card.promptId, sessionId: card.sessionId, runId: card.runId,
          kind: 'confirm', secret: false, allowTextInput: false, customInputActive: false,
          options: card.options.map(id => ({ id, label: id, token: card.available.includes(id) ? id : null })) }]
      }
      const target = await host.request<{ sessionId: number; runId: string; promptId: number; replayed: number; questionIndex?:number } | { ambiguous: true } | null>(
        'im.inbox.prompt', { action: 'lookup-text', eventKey, ...binding })
      if (!target) return []
      if ('ambiguous' in target) return target
      if (target.replayed) return { replayed: true }
      // SQLite 已选定可接收文本的已授权提示，选项令牌由原生按钮单独持有。
      return [{ ...target, scope, kind: 'question', secret: false, allowTextInput: true, customInputActive: true, options: [] }]
    },
    authorize,
    async consumeOption({ promptId, sessionId: id, runId }, option, signal) {
      const receipt = { session_id: id, prompt_id: promptId }
      const failed = { ...receipt, result: { status: 'error' } }
      const target = await host.request<{ sessionId: number; runId: string; token: string } | null>('im.inbox.prompt',
        { action: 'numbered', promptId, option, ...binding })
      if (!target || target.sessionId !== id || target.runId !== runId || !target.token) return failed
      const modelId = await host.request<string | null>('agent.sessions.runModel', { id, runId })
      const config = await model.resolveRunModel(modelId ?? undefined)
      if (signal.aborted || !await authorize() || signal.aborted) return failed
      const result = await host.request<{ runId: string; awaitingText: boolean; replayed?: boolean }>(
        'agent.sessions.respond', { id, runId, promptId, eventId: eventKey, token: target.token, model: config })
      if (result?.replayed) return { ...failed, duplicate: true }
      if (result?.runId !== runId || result.awaitingText !== false) return failed
      return { ...receipt, result: { status: option === 'confirm' ? 'confirmed' : 'cancelled' } }
    },
    async consumeText(prompt, text) {
      const { sessionId: id, runId, promptId } = prompt
      const modelId = await host.request<string | null>('agent.sessions.runModel', { id, runId })
      const config = await model.resolveRunModel(modelId ?? undefined)
      if (!await authorize()) throw new Error('IM 交互授权已失效')
      const response = await host.request<{nextQuestion?:string;replayed?:boolean}>('agent.sessions.respond', {
        id, runId, promptId, eventId: eventKey, text, model: config,
        ...(prompt.questionIndex !== undefined && {questionIndex:prompt.questionIndex}),
      })
      const result = response?.replayed ? {status:'question_replay'}
        : response?.nextQuestion ? {status:'question_next',text:response.nextQuestion}
        : {status:prompt.questionIndex !== undefined && text.trim()==='取消问答' ? 'cancelled' : 'answered'}
      return { session_id: id, prompt_id: promptId, result }
    },
  })
  return handleImTextChoice({ scope, text: isImConfirmationInput(scope, semantic) ? semantic : event.text,
    signal, consume, authorize, reply, feedback: 'confirmation' })
}
