import type { Answer, ExternalQuestion, ExternalInteraction, NativeDriver } from '../../shared/ui.js'
import { rows, str, type Frame, type Rpc } from '../rpc.js'

export interface QuestionRequest {
  prompt: Omit<ExternalInteraction, 'deliveryId'>
  reply(payload: Answer, expired?: boolean): Frame
  resolve?(payload: Answer, rpc: Pick<Rpc, 'call'>): Promise<void>
}

export function questionFields(questions: ExternalQuestion[]) {
  const first = questions[0]!
  return {
    questions, description: first.title,
    options: questions.length === 1 && !first.multiple ? first.options.map((label, i) =>
      ({ id: String(i), label: first.descriptions?.[i] ? label + ' · ' + first.descriptions[i] : label, kind: 'allow_once' as const })) : undefined,
  }
}

// 选项编号只在卡片内使用，回传值从原始问题取得，绝不信任前端提供的标签。
export function questionAnswers(questions: ExternalQuestion[], payload: Answer) {
  const batch = questions.length > 1 || !!questions[0]?.multiple
  if (payload.answer !== undefined && payload.optionId !== undefined) throw new Error()
  let entries: Frame[] = []
  if (batch) {
    try { entries = rows(JSON.parse(str(payload.answer))) } catch { throw new Error() }
  }
  if (batch && entries.length !== questions.length) throw new Error()
  return questions.map((q, i) => {
    const entry = entries[i]
    if (batch && entry?.question_id !== q.id) throw new Error()
    const ids = batch ? entry?.option_ids : payload.optionId === undefined ? undefined : [payload.optionId]
    const text = batch ? entry?.text : payload.answer
    let answer: string
    if (ids !== undefined) {
      if (text !== undefined || !Array.isArray(ids) || !ids.length || (!q.multiple && ids.length !== 1) || new Set(ids).size !== ids.length) throw new Error()
      answer = ids.map(id => {
        const label = q.options.find((_, n) => String(n) === id)
        if (!label) throw new Error()
        return label
      }).join(', ')
    } else {
      if (!q.allowCustom) throw new Error()
      answer = str(text).trim()
    }
    if (!answer || answer.length > 8000) throw new Error()
    return { question: q.title, answer }
  })
}

export function choiceRecord(card: ExternalInteraction, payload: Answer) {
  if (card.kind !== 'question') return
  const option = card.options?.find(o => o.id === payload.optionId)
  if (option?.kind === 'deny' || option?.control === 'skip') return
  const group = card.answerGroup
  const value = option ? option.control ? '' : option.label : str(payload.answer).trim()
  const answer = [group?.selected, value].filter(Boolean).join(', ')
  if (answer) return [{ question: group?.question ?? card.description, answer }]
}

// 桌面和远程共用同一份原题校验。只有远程入口需要把工具参数转换为卡片提交格式。
export function validateCardAnswer(card: ExternalInteraction, payload: Answer) {
  if (payload.optionId !== undefined && payload.answer !== undefined) throw new Error()
  if (card.cancelOptionId && payload.optionId === card.cancelOptionId) return []
  if (card.questions) return questionAnswers(card.questions, payload)
  if (card.kind === 'permission' || card.options?.length) {
    if (!card.options?.some(o => o.id === payload.optionId)) throw new Error()
  } else if (!str(payload.answer).trim() || str(payload.answer).length > 8000) throw new Error()
  return choiceRecord(card, payload)
}

// 只声明原生请求能接受的响应。MiniMax 的多选是逐步单选，改用聊天回复需要另发消息。
export const interactionKinds = {
  codex: ['permission', 'text', 'choice', 'questions'],
  antigravity: ['permission', 'text', 'choice'],
  minimax: ['permission', 'choice'],
  workbuddy: ['permission', 'text', 'choice', 'questions', 'multi_choice'],
  dsh: ['permission'],
} as const satisfies Record<NativeDriver, readonly string[]>

export function remotePrompt(card: ExternalInteraction) {
  const fields = card.questions?.map(q => ({
    id: q.id, title: q.title, selection_mode: q.multiple ? 'multiple' : 'single',
    allow_custom_answer: q.allowCustom,
    options: q.options.map((label, i) => ({ id: String(i + 1), label: q.descriptions?.[i] ? label + ' · ' + q.descriptions[i] : label })),
  }))
  const batch = fields && fields.length > 1
  const options = card.options?.map((o,i) => {
    const control = o.control ?? (o.kind === 'deny' ? o.id === card.cancelOptionId ? 'cancel' : 'reply_in_chat' : undefined)
    return { id: String(i + 1), label: o.label, ...(control && { control }) }
  }) ?? fields?.[0]?.options ?? []
  const kind = card.kind === 'permission' ? 'permission' : batch ? 'questions'
    : fields?.[0]?.selection_mode === 'multiple' ? 'multi_choice' : options.length ? 'choice' : 'text'
  const summary = [card.title, card.target, card.description].filter(Boolean).join(' · ')
  const inspection = [summary, ...(fields ?? []).flatMap(q => [q.title, ...q.options.map(o => o.label)]),
    ...options.map(o => o.label)].join('\n')
  const restricted = summary.length > 600 || (fields?.length ?? 0) > 20 ||
    /password|credential|secret|token|验证码|密码|密钥|凭据|口令|api[_ -]?key/i.test(JSON.stringify([inspection, fields, card.options?.map(o => o.id), card.answerGroup?.selected]))
  return { restricted, inspection, visible: { kind, summary, risk: card.risk,
    ...(card.answerGroup && { stepwise: true, selected: card.answerGroup.selected }),
    ...(kind === 'permission' ? {} : batch ? { questions: fields } : { options, allow_custom_answer: fields?.[0]?.allow_custom_answer ?? kind === 'text' }) } }
}

export class InvalidAnswer extends Error {}

// 对外只接受本步从 1 开始的序号，确认和投递仍使用原生选项。
function optionIds(ids: unknown, count: number, multiple = false) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    throw new InvalidAnswer('option_ids 必须包含不重复的当前选项编号。')
  if (!multiple && ids.length > 1) throw new InvalidAnswer('本步仅接受一个选项，请用 option_ids 传一个编号，提交后再看下一步。')
  return ids.map(id => {
    if (typeof id !== 'string' || !/^[1-9]\d*$/.test(id) || Number(id) > count)
      throw new InvalidAnswer('选项编号无效，请原样使用本次 options 返回的 id，不要拆分或拼接。')
    return Number(id) - 1
  })
}

export function remoteAnswer(card: ExternalInteraction, args: Frame) {
  const { decision, answer, answers, option_id, option_ids } = args
  if ([decision, answer, answers, option_id, option_ids].filter(v => v !== undefined).length !== 1) throw new Error()
  let payload: Answer
  const fields = card.questions
  if (card.kind === 'permission') {
    if (decision !== 'allow_once' && decision !== 'deny') throw new InvalidAnswer('权限请求只能用 decision，由主人确认。')
    payload = { optionId: card.options?.find(o => o.kind === decision)?.id }
  } else if (fields && fields.length > 1) {
    if (!Array.isArray(answers) || answers.length !== fields.length)
      throw new InvalidAnswer('多题请用 answers 按原顺序一次答全。')
    payload = { answer: JSON.stringify(fields.map((q,i) => {
      const entry = answers[i]
      if (entry?.question_id !== q.id) throw new InvalidAnswer('请按 questions 原顺序提供对应的 question_id。')
      if (entry.option_ids === undefined) {
        if (!q.allowCustom || typeof entry.text !== 'string' || !entry.text.trim()) throw new InvalidAnswer('请按本题允许的格式填写文本或选择编号。')
        return { question_id:q.id, text:entry.text }
      }
      if (entry.text !== undefined) throw new InvalidAnswer('每题只能提供 option_ids 或 text。')
      return { question_id:q.id, option_ids:optionIds(entry.option_ids,q.options.length,q.multiple).map(String) }
    })) }
  } else {
    const q = fields?.[0]
    const count = q?.options.length ?? card.options?.length ?? 0
    const custom = q?.allowCustom ?? !count
    if (answers !== undefined || decision !== undefined)
      throw new InvalidAnswer(count ? '当前是单题，请直接用 response.option_ids，勿传 answers 或自行构造题号。' : '当前是文本题，请用 response.text。')
    const ids = option_id !== undefined ? [option_id] : option_ids
    if (!count && ids !== undefined) throw new InvalidAnswer('当前没有预设选项，请用 response.text。')
    if (ids === undefined && !custom) throw new InvalidAnswer('本步不允许自填，请用 response.option_ids 选择当前选项。')
    const indices = ids === undefined ? undefined : optionIds(ids,count,q?.multiple)
    if (q?.multiple) {
      payload = { answer: JSON.stringify([{ question_id:q.id, option_ids:indices?.map(String), text:answer }]) }
    } else if (indices) {
      payload = { optionId: q ? String(indices[0]) : card.options![indices[0]!]!.id }
    } else payload = { answer: str(answer).trim() }
  }
  const record = validateCardAnswer(card, payload)
  const option = card.options?.find(o => o.id === payload.optionId)
  const proposed = card.kind === 'permission' ? decision === 'deny' ? '拒绝' : '允许一次'
    : record?.map(item => fields && fields.length > 1 ? item.question + '：' + item.answer : item.answer).join('\n') || option?.label
  if (!proposed) throw new Error()
  return { payload, proposed }
}
