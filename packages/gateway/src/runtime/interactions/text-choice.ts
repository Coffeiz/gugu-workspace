import { submitImChoice, type ImChoiceReceipt } from './lifecycle.js'
import { canAcceptInteractionText } from '@gugu/agent/interactions/consume-text'
import { casefoldSearchText } from '@gugu/search'
import { asciiDecimalDigits, isDecimalDigits } from '@gugu/core/shared/unicode-decimal'
import { supportsImConfirmationText } from '../delivery/prompt.js'
import type { ImPreflightScope } from '../inbound/preflight.js'

export interface ImTextChoiceResult {
  readonly status: 'awaiting_text' | 'selected' | 'replay' | 'error' | 'question_next'
  readonly reason?: 'ambiguous' | 'unavailable' | 'unknown'
  readonly text?: string
  readonly confirmationFeedback?: string
}

/** 回执说明已经收到决定，业务执行结果由后续运行单独反馈。 */
function imConfirmationFeedback(option: string) {
  if (option === 'confirm') return '已确认，咕咕会继续处理。'
  if (option === 'cancel') return '已取消本次操作。'
  return undefined
}

export function isImConfirmationNumber(text: string) {
  return /^[12１２]$/u.test(text.trim())
}

export interface ImTextChoicePrompt {
  readonly promptId?: number
  readonly kind: string
  readonly secret: boolean
  readonly allowTextInput: boolean
  readonly customInputActive: boolean
  /** 保留 schema 声明顺序；已消费选项仍占序号，但 token=null。 */
  readonly options: readonly { readonly id: string; readonly label: string; readonly token: string | null }[]
}
export function selectImTextChoice(prompt: ImTextChoicePrompt, text: string):
  { readonly action: 'option'; readonly token: string } | { readonly action: 'text' } | null {
  const value = text.trim()
  if (prompt.secret || !value) return null
  if (prompt.kind === 'confirm' && !isImConfirmationNumber(value)) return null
  if (['choice', 'confirm'].includes(prompt.kind) && Array.from(value).length <= 200) {
    const index = isDecimalDigits(value) ? Number(asciiDecimalDigits(value)) : 0
    const folded = casefoldSearchText(value)
    const selected = (index >= 1 && index <= prompt.options.length ? prompt.options[index - 1] : undefined)
      ?? prompt.options.find(option => [option.id, option.label].some(label => casefoldSearchText(label.trim()) === folded))
    if (selected) return selected.token ? { action: 'option', token: selected.token } : null
  }
  return canAcceptInteractionText(prompt)
    ? { action: 'text' } : null
}


export interface ScopedImTextPrompt extends ImTextChoicePrompt {
  readonly scope: Omit<ImPreflightScope, 'eventId'>
  readonly questionIndex?: number
  readonly promptId: number
  readonly sessionId: number
  readonly runId?: string
}
function sameScope(left: ScopedImTextPrompt['scope'], right: ImPreflightScope): boolean {
  return left.ownerId === right.ownerId && left.botId === right.botId && left.platform === right.platform &&
    left.chatType === right.chatType && left.chatId === right.chatId && left.platformUserId === right.platformUserId
}

export type ImChoiceMatch =
  | { prompt: ScopedImTextPrompt; choice: NonNullable<ReturnType<typeof selectImTextChoice>>; optionId?: string }
  | { replayed: true } | { ambiguous: true } | { unavailable: true } | null

export function isImConfirmationInput(scope: ImPreflightScope, text: string) {
  return (scope.chatType === 'c2c' || scope.botMentioned === true) && isImConfirmationNumber(text)
}

/** 可在宿主事务内调用。匹配前不签发令牌，匹配后不按最新卡重新选择。 */
export function matchImTextChoice(scope: ImPreflightScope, text: string, prompts: readonly ScopedImTextPrompt[],
  candidateIds = prompts.map(prompt => prompt.promptId)): ImChoiceMatch {
  for (const prompt of prompts) {
    if (!sameScope(prompt.scope, scope) || !Number.isSafeInteger(prompt.promptId) || prompt.promptId <= 0 ||
        !Number.isSafeInteger(prompt.sessionId) || prompt.sessionId <= 0) throw new Error('IM 交互作用域无效')
  }
  const ambiguous = new Set(candidateIds).size > 1
  for (const prompt of prompts) {
    if (prompt.secret) continue
    if (prompt.kind === 'confirm') {
      if (!isImConfirmationInput(scope, text)) continue
      if (!supportsImConfirmationText({ ...prompt, prompt_id: prompt.promptId })) return { unavailable: true }
    }
    const choice = selectImTextChoice(prompt, text)
    if (!choice) continue
    if (ambiguous) return { ambiguous: true }
    if (choice.action === 'text') return { prompt, choice }
    const matching = prompt.options.filter(option => option.token === choice.token)
    if (matching.length !== 1) return { unavailable: true }
    return { prompt, choice, optionId: matching[0]!.id }
  }
  return null
}

export function createImTextChoiceConsumer(options: {
  service?: {
    respond?(ownerId: string, promptId: number, token: string, eventId?: string): Promise<ImChoiceReceipt>
    resumeText?(ownerId: string, promptId: number, text: string, eventId?: string, questionIndex?: number): Promise<ImChoiceReceipt>
  }
  consumeText?(prompt: ScopedImTextPrompt, text: string, scope: ImPreflightScope, signal: AbortSignal): Promise<ImChoiceReceipt>
  consumeOption?(prompt: ScopedImTextPrompt, option: string, signal: AbortSignal): Promise<ImChoiceReceipt>
  /** PostgreSQL 在锁内完成匹配，其余适配器交回作用域内的候选卡。 */
  find(scope: ImPreflightScope, signal: AbortSignal, text?: string): Promise<readonly ScopedImTextPrompt[] | ImChoiceMatch>
  /** 临执行再次检查可信 Bot/作用域和 prompt-session 绑定；不能只按 owner 查询。 */
  authorize(scope: ImPreflightScope, promptId: number, sessionId: number, signal: AbortSignal): Promise<boolean>
}) {
  const { service, consumeText } = options
  if ((!service?.resumeText && !consumeText) || typeof options.find !== 'function' || typeof options.authorize !== 'function')
    throw new TypeError('IM 文本交互服务未完整配置')
  return async (scope: ImPreflightScope, text: string, signal: AbortSignal): Promise<ImTextChoiceResult | null> => {
    signal.throwIfAborted()
    const prompts = await options.find(scope, signal, text)
    const match = prompts && 'length' in prompts ? matchImTextChoice(scope, text, prompts) : prompts
    if (!match) return null
    if ('replayed' in match) return { status: 'replay' }
    if (!('prompt' in match)) return { status: 'error', reason: 'ambiguous' in match ? 'ambiguous' : 'unavailable' }
    const { prompt, choice, optionId } = match
    if (!sameScope(prompt.scope, scope)) throw new Error('IM 交互作用域无效')
    const outcome = await submitImChoice(prompt,
      () => options.authorize(scope, prompt.promptId, prompt.sessionId, signal),
      async () => {
        if (choice.action === 'option') {
          try {
            if (options.consumeOption && optionId) return await options.consumeOption(prompt, optionId, signal)
            if (!service?.respond) throw new Error('IM 动作服务未配置')
            return await service.respond(scope.ownerId, prompt.promptId, choice.token, scope.eventId)
          } catch (error) {
            if (prompt.kind !== 'confirm') throw error
            // IPC 或提交响应中断不能证明事务已回滚，不再投递本次决定。
            return { session_id: prompt.sessionId, prompt_id: prompt.promptId, result: { status: 'unknown' } }
          }
        }
        if (consumeText) return consumeText(prompt, text, scope, signal)
        if (!service?.resumeText) throw new Error('IM 文本服务未配置')
        return service.resumeText(scope.ownerId, prompt.promptId, text, scope.eventId || undefined,
          ...(prompt.questionIndex === undefined ? [] : [prompt.questionIndex] as const))
      }, signal)
    if (!outcome) {
      if (prompt.kind === 'confirm') return { status: 'error' }
      throw new Error('IM 交互授权已失效')
    }
    if (outcome.replayed) return { status: 'replay' }
    if (!outcome.accepted) return outcome.receipt.result.status === 'unknown'
      ? { status: 'error', reason: 'unknown' } : { status: 'error' }
    const result = outcome.receipt
    if (prompt.kind === 'confirm') {
      if (result.result.status !== (optionId === 'confirm' ? 'confirmed' : 'cancelled')) return { status: 'error' }
      return { status: 'selected', confirmationFeedback: imConfirmationFeedback(optionId ?? ''),
        ...(typeof result.result.text === 'string' ? { text: result.result.text } : {}) }
    }
    if (result.result.status === 'question_next') return { status: 'question_next', text: String(result.result.text) }
    if (prompt.questionIndex !== undefined) {
      if (result.result.status === 'cancelled') return { status: 'question_next', text: '已取消问答。' }
      if (result.result.status === 'answered') return { status: 'question_next', text: '已提交全部答案，咕咕会继续处理。' }
    }
    return outcome.awaitingText ? { status: 'awaiting_text' }
      : { status: 'selected', ...(typeof result.result.text === 'string' ? { text: result.result.text } : {}) }
  }
}
