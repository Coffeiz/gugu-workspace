import { randomUUID } from 'node:crypto'
import { object, rows, str, type Frame } from '../../../rpc.js'
import { questionAnswers, questionFields, type QuestionRequest } from '../../questions.js'
import type { ExternalQuestion } from '../../../../shared/ui.js'

// 只有原生工具元数据能区分问卷与授权。识别后若格式错误必须拒绝，不能退回普通批准。
export function nativeQuestion(p: Frame): QuestionRequest | null | undefined {
  const tool = object(p.toolCall)
  const questions = parseQuestions(tool)
  if (!questions) return questions
  if (!str(p.sessionId)) return null
  const cancelOptionId = 'skip'
  return {
    prompt: { requestId: randomUUID(), createdAt: new Date().toISOString(), kind: 'question',
      title: '需要回答', cancelOptionId, ...questionFields(questions) },
    // 扩展确认后仅关闭挂起的权限请求，不再发送任何许可。
    reply: () => ({ outcome: { outcome: 'cancelled' } }),
    resolve(payload, rpc) {
      const skip = payload.optionId === cancelOptionId && payload.answer === undefined
      const answers = skip ? undefined : Object.fromEntries(questionAnswers(questions, payload).map((a, i) => [questions[i]!.id, a.answer]))
      return rpc.call('_codebuddy.ai/resolveInterruption', {
        sessionId: p.sessionId, toolCallId: tool.toolCallId, decision: skip ? 'deny' : 'allow', ...(answers && { answers }),
      }).then(ack => {
        if (ack.resolved !== true || ack.queued !== false) throw new Error()
      })
    },
  }
}

function parseQuestions(tool: Frame): ExternalQuestion[] | null | undefined {
  const meta = object(tool._meta)
  if (meta['codebuddy.ai/toolName'] !== 'AskUserQuestion') return
  const input = object(tool.rawInput).questions
  if (!str(tool.toolCallId) || !Array.isArray(input) || !input.length ||
    input.length > 20 || meta['codebuddy.ai/sandboxIntercept'] || meta['codebuddy.ai/runtimeSecurity'] ||
    meta['codebuddy.ai/sensitiveProtectionApproval'] || meta['codebuddy.ai/mcpUiIntercept']) return null
  const questions: ExternalQuestion[] = []
  for (const raw of input) {
    const q = object(raw)
    const title = str(q.question)
    if (!title.trim() || q.isSecret || q.is_secret || q.secret || q.writeOnly || q.format === 'password' ||
        questions.some(item => item.title === title) || !Array.isArray(q.options) || q.options.length > 50 ||
        (q.multiSelect !== undefined && typeof q.multiSelect !== 'boolean')) return null
    const options = rows(q.options).map(o => str(o.label))
    if ((!options.length && q.allowCustom === false) || options.length !== q.options.length || options.some(o => !o.trim()) || new Set(options).size !== options.length) return null
    questions.push({ id: 'q_' + questions.length, title, options, descriptions: rows(q.options).map(o => str(o.description)),
      multiple: q.multiSelect === true, allowCustom: q.allowCustom !== false })
  }
  return questions
}

// 回放仅使用同一原生工具编号的完整问卷和结果，不解析聊天正文。
export function replayQuestions() {
  const pending = new Map<string, ExternalQuestion[]>()
  return (update: Frame) => {
    const id = str(update.toolCallId)
    if (!id || !['tool_call', 'tool_call_update'].includes(str(update.sessionUpdate))) return
    const parsed = parseQuestions(update)
    if (parsed) pending.set(id, parsed)
    else {
      const name = object(update._meta)['codebuddy.ai/toolName']
      if (name && (update.rawInput || name !== 'AskUserQuestion')) pending.delete(id)
    }
    if (!['completed', 'failed', 'cancelled'].includes(str(update.status))) return
    const questions = pending.get(id)
    pending.delete(id)
    if (!questions || update.status !== 'completed') return
    const output = object(update.rawOutput)
    const answers = object(output.answers)
    const lines = (str(update.rawOutput) || str(output.content) ||
      rows(update.content).map(block => str(object(block.content).text)).join('\n')).trim().split(/\r?\n/u)
    const items = questions.map(q => {
      const prefix = '· ' + q.title + ' → '
      const line = lines.find(s => s.trim().startsWith(prefix))
      const value = answers[q.id] ?? answers[q.title]
      const answer = Array.isArray(value) && value.every(v => typeof v === 'string')
        ? value.join(', ') : str(value) || line?.trim().slice(prefix.length).trim() || ''
      return { question: q.title, answer }
    })
    if (items.every(item => item.answer && item.answer.length <= 8000)) return { items }
  }
}
