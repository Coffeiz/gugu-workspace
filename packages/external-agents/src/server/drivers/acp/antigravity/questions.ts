import { randomUUID } from 'node:crypto'
import { object, rows, str, type Frame } from '../../../rpc.js'
import { questionAnswers, questionFields, type QuestionRequest } from '../../questions.js'

// agy 以结束轮次的待答工具承载单题，原生续发只接受文本。
export function pendingQuestion(update: Frame): QuestionRequest | undefined {
  if (update.name !== 'ask_question' || update.status !== 'pending' || !str(update.toolCallId)) return
  const fields = rows(object(update.rawInput).questions)
  const field = fields[0]
  if (fields.length !== 1 || !field || field.is_multi_select || field.isSecret || field.secret ||
      field.is_secret || field.writeOnly || field.format === 'password' || !str(field.question).trim()) return
  const options = field.options
  if (!Array.isArray(options) || options.some(o => !str(o).trim()) || new Set(options).size !== options.length) return
  const questions = [{ id: '0', title: str(field.question), options, allowCustom: true }]
  return {
    prompt: { requestId: randomUUID(), createdAt: new Date().toISOString(), kind: 'question',
      title: '需要回答', ...questionFields(questions) },
    reply: (payload, expired) => expired ? {} : { text: questionAnswers(questions, payload)[0]!.answer },
  }
}

// 只配对紧邻待答工具的原生选项。普通续聊和无法核实来源的自由文本保留原文。
export function replayQuestions() {
  let pending: QuestionRequest | undefined
  return (update: Frame) => {
    const previous = pending
    pending = pendingQuestion(update)
    const content = object(update.content)
    if (!previous || update.sessionUpdate !== 'user_message_chunk' || content.type !== 'text') return
    const answer = str(content.text)
    if (previous.prompt.questions?.[0]?.options.includes(answer))
      return { items: [{ question: previous.prompt.description, answer }] }
  }
}
