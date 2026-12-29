import { resolveImToolLabel } from '@gugu/core/im/run-delivery'

/** 平台发送前重新核验权限，拒绝时由调用方选择对应的回执。 */
export async function sendAuthorizedImPrompt<T>(
  authorize: () => Promise<boolean>, send: () => Promise<T>, rejected: T,
): Promise<T> {
  if (!await authorize()) return rejected
  return send()
}

/** 先登记投递，登记成功才发送；发送结算交由 Host 持久化。 */
export async function deliverImPrompt<T>(ports: {
  reserve(): Promise<boolean>
  authorize(): Promise<boolean>
  send(): Promise<T>
  settle(outcome: T): Promise<void>
  rejected: T
}) {
  if (!await ports.reserve()) return
  let outcome = ports.rejected
  try {
    outcome = await sendAuthorizedImPrompt(ports.authorize, ports.send, ports.rejected)
  } finally {
    await ports.settle(outcome)
  }
}

interface ImChoiceText {
  kind?: unknown; prompt_id?: number; resolved?: unknown; secret_fields?: readonly unknown[]
  title?: string; body?: string; tool_name?: unknown; allow_text_input?: boolean; task_paused?: boolean
  options?: readonly { id?: string; label?: string; token?: string | null }[]
}

export function supportsImConfirmationText(prompt: ImChoiceText): boolean {
  return prompt.kind === 'confirm' && !prompt.resolved && !prompt.secret_fields?.length &&
    Number.isSafeInteger(prompt.prompt_id) && Number(prompt.prompt_id) > 0 && prompt.options?.length === 2 &&
    ['confirm', 'cancel'].every(id => prompt.options?.some(option => option.id === id && option.token))
}

// 群内只显示可信操作类型，不能回显命令、路径或邮件等参数。
function groupSummary(prompt: Pick<ImChoiceText, 'tool_name'>) {
  const name = typeof prompt.tool_name === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(prompt.tool_name) ? prompt.tool_name : undefined
  const label = resolveImToolLabel(name === 'session_set' ? 'agent_set' : name, undefined, undefined, 'zh-CN')
  const detail = '请在咕咕客户端核对详情。'
  return !name || label === name || label === '工具' ? detail : label + '，' + detail
}

/** 所有平台的文字选项按原卡顺序展示。原生按钮仍使用独立的一次性令牌。 */
export function formatImChoiceText(prompt: ImChoiceText, group: boolean, native = false): string {
  const confirm = prompt.kind === 'confirm'
  const title = prompt.title || (confirm ? '请确认操作' : '需要确认')
  const body = confirm && group ? groupSummary(prompt) : prompt.body?.trim()
  const heading = [title, body].filter(Boolean).join('\n')
  if (confirm && !supportsImConfirmationText(prompt)) return group ? heading : heading + '\n请在咕咕客户端处理。'
  const choices = (prompt.options ?? []).map((option, i) => {
    const label = confirm ? (option.id === 'confirm' ? '确认' : '取消') : option.label || option.id || '选项'
    return (i + 1) + '. ' + label
  }).join('\n')
  let instruction = group ? '请发起人 @机器人 回复序号。' : '请回复选项序号。'
  if (!confirm) {
    instruction = native ? '请点击下方按钮；若未显示按钮，可回复选项序号或选项文字。' : '请直接回复选项序号或选项文字。'
    if (prompt.allow_text_input) instruction = native
      ? '请点击下方按钮；如需其他回答，请点击“自定义回复”后发送内容；若按钮未显示，可回复选项序号或文字。'
      : '请回复选项序号或选项文字；如需其他回答，请回复“自定义回复”后发送内容。'
  }
  const prefix = !confirm && prompt.task_paused ? '⏸️ 任务已暂停，等待确认。\n' : ''
  return prefix + [heading, choices, instruction].join('\n\n')
}

export function projectImChoiceButtons<T extends {
  prompt_id?: number; kind?: unknown; tool_name?: unknown; selection_mode?: unknown; task_paused?: unknown; body?: string
  resolved?: unknown; secret_fields?: readonly unknown[]
  options: { id: string; token: string }[]
}>(prompt: T, includeTextHint = false, group = false): T | null {
  if (prompt.resolved === true || prompt.secret_fields?.length || prompt.selection_mode === 'multiple'
    || (prompt.task_paused !== true && prompt.kind !== 'confirm' && prompt.kind !== 'choice' && prompt.kind !== 'question'))
    return null
  const options = prompt.options.filter(option => Boolean(option.token))
  if (!options.length) return null
  if (prompt.kind === 'confirm') return { ...prompt, options,
    ...(group ? { body: groupSummary(prompt) } : {}) }
  if (!includeTextHint || !options.some(option => option.id === '__custom_reply__')) return { ...prompt, options }
  return { ...prompt, options, body: [prompt.body, '如需自由作答，请点击「自定义回复」后发送文字。'].filter(Boolean).join('\n') }
}

type PromptReceipt = { outcome: string; platformMessageIds: readonly string[] }

/** 保留原生按钮回执。只有确认未投递时才允许在同一作用域改发数字选项。 */
export async function deliverImConfirmation(prompt: ImChoiceText,
  group: boolean, authorize: () => Promise<boolean>, native: () => Promise<PromptReceipt>,
  text: (message: string) => Promise<PromptReceipt>): Promise<string | null> {
  if (!await authorize()) return null
  const receipt = await native()
  if (receipt.outcome === 'accepted' && receipt.platformMessageIds.length === 1) return receipt.platformMessageIds[0]!
  if (receipt.outcome !== 'rejected' || receipt.platformMessageIds.length || !supportsImConfirmationText(prompt) || !await authorize()) return null
  const fallback = await text(formatImChoiceText(prompt, group))
  return fallback.outcome === 'accepted' && fallback.platformMessageIds.length ? 'text:' + fallback.platformMessageIds[0] : null
}
