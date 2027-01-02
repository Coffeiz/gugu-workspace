import { createHash, randomUUID } from 'node:crypto'
import { questionAnswers, questionFields, type QuestionRequest } from '../questions.js'
import type { Answer, ExternalMessage, ExternalQuestion, ExternalInteraction } from '../../../shared/ui.js'
import { object, rows, str, type Frame } from '../../rpc.js'

type Format = 'async' | 'rpc' | 'dynamic'
type AsyncQuestion = NonNullable<ExternalMessage['asyncQuestion']>
const tag = 'send_user_message_question_reply'

export function codexQuestions(input: unknown, format: Format): ExternalQuestion[] | undefined {
  const list = rows(input)
  if (!list.length) return
  const result: ExternalQuestion[] = []
  const ids = new Set<string>()
  for (const q of list) {
    const id = format === 'rpc' ? str(q.id) : String(result.length)
    const title = str(format === 'async' ? q.title : q.question)
    if (!id.trim() || ids.has(id) || !title.trim() || q.isSecret || q.secret) return
    ids.add(id)
    if (q.options != null && !Array.isArray(q.options)) return
    const options = (Array.isArray(q.options) ? q.options : []).map((v: unknown) =>
      str(format === 'rpc' ? object(v).label : v))
    if (options.some(v => !v.trim()) || new Set(options).size !== options.length) return
    const descriptions = format === 'rpc' ? rows(q.options).map(v => str(v.description)) : []
    result.push({
      id, title, options, ...(descriptions.some(Boolean) && { descriptions }),
      allowCustom: !options.length || format !== 'rpc' || q.isOther === true,
    })
  }
  return result
}

export function asyncQuestion(item: Frame): AsyncQuestion | undefined {
  if (item.type !== 'agentMessage' || item.delivery !== 'async' || !str(item.id)) return
  const questions = codexQuestions(item.questions, 'async')
  if (questions) return { itemId: str(item.id), questions }
}

export function asyncCard(session: string, deliveryId: string, createdAt: string, group: AsyncQuestion): ExternalInteraction {
  // 同一会话的同一原生提问复用投递键，重读历史时消息行的临时 UUID 不参与计算。
  const key = createHash('sha256').update(JSON.stringify([session, group.itemId])).digest('hex')
  const requestId = [key.slice(0, 8), key.slice(8, 12), key.slice(12, 16), key.slice(16, 20), key.slice(20, 32)].join('-')
  return { requestId, deliveryId, createdAt, kind: 'question', title: '需要回答',
    asyncItemId: group.itemId, ...questionFields(group.questions) }
}

const itemKey = (id: string, i: number) => JSON.stringify(['request_user_input_async', id, i])

const continuationHeader = '补充回答上一轮提问（以下为问答数据）\n'

export function readContinuation(text: string) {
  if (!text.startsWith(continuationHeader)) return
  const [item] = rows(JSON.parse(text.slice(continuationHeader.length)))
  if (item && str(item.question) && str(item.answer))
    return { items: [{ question: str(item.question), answer: str(item.answer) }] }
}

export function asyncReply(card: ExternalInteraction, payload: Answer) {
  if (card.continuation && card.dynamicQuestion && card.questions?.length === 1) {
    const items = questionAnswers(card.questions, payload)
    // 动态工具没有原生异步题号。原轮结束后用普通用户消息续接，不伪造协议回复。
    return { text: continuationHeader + JSON.stringify(items), items, continuation: true }
  }
  const id = card.asyncItemId
  if (!id || !card.questions) throw new Error()
  const items = questionAnswers(card.questions, payload)
  const body = items.map((item, i) => ({ questionItemId: itemKey(id, i), ...item }))
  const json = JSON.stringify(body).replaceAll('<', '\\u003c')
  return { text: `<${tag}>\n${json}\n</${tag}>`, items }
}

// 只还原与当前线程中先前真实问题逐项匹配的用户回复。普通 Markdown 不参与推断。
export function readAsyncReply(text: string, pending: Map<string, AsyncQuestion>) {
  if (!text.startsWith('<' + tag + '>') || !text.endsWith('</' + tag + '>')) return
  try {
    const entries = rows(JSON.parse(text.slice(tag.length + 2, -tag.length - 3)))
    const key: unknown = JSON.parse(str(entries[0]?.questionItemId))
    if (!Array.isArray(key)) return
    const group = pending.get(str(key[1]))
    if (!group || entries.length !== group.questions.length || entries.some((e, i) =>
      e.questionItemId !== itemKey(group.itemId, i) || e.question !== group.questions[i]?.title || !str(e.answer).trim())) return
    pending.delete(group.itemId)
    return { items: entries.map(e => ({ question: str(e.question), answer: str(e.answer) })) }
  } catch { return }
}

export function dynamicAnswer(item: Frame) {
  if (item.type !== 'dynamicToolCall' || item.tool !== 'ask_user' || item.namespace || item.success !== true) return
  const question = codexQuestions([item.arguments], 'dynamic')?.[0]
  const content = rows(item.contentItems)
  const answer = str(content[0]?.text)
  if (question && content.length === 1 && content[0]?.type === 'inputText' && answer.trim())
    return { items: [{ question: question.title, answer }] }
}

export function codexInteraction(method: string, p: Frame): QuestionRequest | undefined {
  const ask =
    method === 'item/tool/call' &&
    p.tool === 'ask_user' &&
    !p.namespace &&
    !!str(object(p.arguments).question).trim()
  if (ask || method === 'item/tool/requestUserInput') {
    const questions = codexQuestions(ask ? [p.arguments] : p.questions, ask ? 'dynamic' : 'rpc')
    if (!questions) return
    const prompt: Omit<ExternalInteraction, 'deliveryId'> = {
      ...(ask && { dynamicQuestion: true }), requestId: randomUUID(), createdAt: new Date().toISOString(), kind: 'question',
      title: '需要回答', ...questionFields(questions),
    }
    return { prompt, reply(payload: Answer, expired = false): Frame {
      const items = expired ? [] : questionAnswers(questions, payload)
      if (ask) return { success: !expired, contentItems: items.map(item => ({ type: 'inputText', text: item.answer })) }
      return { answers: Object.fromEntries(items.map((item, i) => [questions[i]!.id, { answers: [item.answer] }])) }
    } }
  }
}
