import { parseImDecision, createImTextChoiceConsumer, type ImReceivedMessage } from '@gugu/gateway'
import type { IpcHost } from '../../../../adapters/ipc/types.js'
import type { createDesktopAgentModelService } from '../../../agent/model.js'

export type DesktopImTextConsumer = (
  event: ImReceivedMessage, connectionId: string, eventKey: string,
  authorize: () => Promise<boolean>, signal: AbortSignal,
) => ReturnType<typeof consumeDesktopImText>

export async function consumeDesktopImText(host: IpcHost,
  model: Pick<ReturnType<typeof createDesktopAgentModelService>, 'resolveRunModel'>,
  event: ImReceivedMessage, connectionId: string, eventKey: string, authorize: () => Promise<boolean>,
  signal = new AbortController().signal) {
  const decision = parseImDecision(event.text)
  if (decision) {
    const error = { status:'error' as const }
    if (signal.aborted || event.scope.chatType !== 'c2c' || !await authorize()) return error
    const target = await host.request<{ sessionId:number; runId:string; token:string } | null>('im.inbox.prompt',
      { action:'numbered', ...decision, platform:event.scope.platform, connectionId })
    if (!target) return error
    const {sessionId:id, runId, token} = target
    const modelId = await host.request<string | null>('agent.sessions.runModel',{ id, runId })
    const config = await model.resolveRunModel(modelId ?? undefined)
    if (signal.aborted || !await authorize()) return error
    await host.request('agent.sessions.respond',{ id,runId,promptId:decision.promptId,eventId:eventKey,token,model:config })
    return { status:'selected' as const }
  }
  const consume = createImTextChoiceConsumer({
    async find(scope) {
      const target = await host.request<{ sessionId: number; runId: string; promptId: number; replayed: number; questionIndex?:number } | { ambiguous: true } | null>(
        'im.inbox.prompt', { action: 'lookup-text', platform: scope.platform, connectionId, eventKey,
          ...(scope.chatType === 'group' ? { initiator: scope.platformUserId } : {}) })
      if (!target) return []
      if ('ambiguous' in target) return target
      if (target.replayed) return { replayed: true }
      // SQLite 已选定可接收文本的已授权提示，选项令牌由原生按钮单独持有。
      return [{ ...target, scope, kind: 'question', secret: false, allowTextInput: true, customInputActive: true, options: [] }]
    },
    authorize,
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
  return consume({ ...event.scope, eventId: eventKey }, event.text, signal)
}
