import type { ImPreflightScope } from '../inbound/preflight.js'
import type { ImTextChoiceResult } from './text-choice.js'

export interface ImChoiceReceipt {
  duplicate?: boolean
  session_id: number
  prompt_id: number
  result: { status?: unknown; text?: unknown; question_index?: unknown; question_review?: unknown }
}

/** 数字与原生动作共用提交边界。宿主负责锁、令牌兑换和事务，不在此重试。 */
export async function submitImChoice(target: { sessionId: number; promptId: number },
  authorize: () => Promise<boolean>, submit: () => Promise<ImChoiceReceipt>, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (!await authorize()) return null
  signal?.throwIfAborted()
  const receipt = await submit()
  if (receipt.session_id !== target.sessionId || receipt.prompt_id !== target.promptId)
    throw new Error('IM 交互返回作用域无效')
  const status = receipt.result.status
  return { receipt, accepted: typeof status === 'string' && status !== 'error' && status !== 'unknown', replayed: !!receipt.duplicate || status === 'question_replay',
    awaitingText: status === 'awaiting_text' }
}

/** 原生按钮由平台应答或更新原卡，不追加群消息。 */
export function imNativeChoiceFeedback(outcome: { accepted: boolean; awaitingText?: boolean; nextQuestion?: unknown }) {
  if (!outcome.accepted) return { toast: '交互已失效', card: '交互已失效' }
  const hint = '请直接发送你的回复，咕咕会继续处理。'
  return outcome.awaitingText ? { toast: hint, card: hint } : { toast: '已收到选择',
    card: outcome.nextQuestion ? '已保存本题答案，请查看后续提示。' : '已确认收到选择，咕咕将继续处理。' }
}

export type ImChoiceReply = (text: string, authorize: () => Promise<boolean>) => Promise<unknown>

/** 回执不参与事务。已提交的动作即使反馈送达未知也不能重新入队。 */
async function finishImTextChoice(choice: ImTextChoiceResult, signal: AbortSignal,
  authorize: () => Promise<boolean>, reply?: ImChoiceReply) {
  if (!reply || choice.status === 'replay') return
  const valid = async () => !signal.aborted && await authorize() && !signal.aborted
  const message = choice.reason === 'ambiguous' ? '有多项操作等待确认，请使用原卡按钮或在咕咕客户端处理。'
    : choice.reason === 'unavailable' ? '确认选项已失效，请在咕咕客户端核对。'
    : choice.reason === 'unknown' ? '暂时无法确认操作是否生效，请在咕咕客户端核对，勿重复提交。'
    : choice.status === 'error' ? '交互尚未生效，请在咕咕客户端核对。'
    : choice.status === 'question_next' ? (choice.text || '请继续回答。')
    : choice.status === 'awaiting_text' ? '请直接发送你的回复，咕咕会继续处理。'
    : choice.confirmationFeedback ?? `已选择：${choice.text || '已选择'}，继续处理。`
  if (!choice.confirmationFeedback && choice.status !== 'error') {
    if (await valid()) await reply(message, valid)
    return
  }
  try { if (await valid()) await reply(message, valid) }
  catch { /* 提交与出站相互独立，平台可能已收件，禁止再发。 */ }
}

/** 只有明确未命中才能继续普通入站；确认结果未知时不重试、不宣称失败。 */
export async function handleImTextChoice(input: {
  scope: ImPreflightScope
  text: string
  signal: AbortSignal
  consume(scope: ImPreflightScope, text: string, signal: AbortSignal): Promise<ImTextChoiceResult | null>
  authorize(): Promise<boolean>
  reply?: ImChoiceReply
  feedback?: 'all' | 'confirmation'
}): Promise<ImTextChoiceResult | null> {
  const { signal, text, authorize, reply } = input
  const scope = Object.freeze({ ...input.scope })
  const choice = await input.consume(scope, text, signal)
  if (!choice) return null
  if (choice.confirmationFeedback || choice.status === 'error' || choice.status === 'question_next' || input.feedback !== 'confirmation')
    await finishImTextChoice(choice, signal, authorize, reply)
  return choice
}
