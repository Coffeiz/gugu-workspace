import { display } from '../../tools.js'
import { object, rows, str, type Frame } from '../../../rpc.js'
import type { AgentQuestionRecord } from '../../../../shared/ui.js'
import type { AcpPermissionQuestion } from '../providers.js'

const PREFIX = 'questionnaire:'
const MAX_OPTIONS = 50
const MARKDOWN_ESCAPE = /\\([\\`*_[~])/gu

function optionKind(value: unknown): 'allow_once' | 'deny' | undefined {
  return value === 'allow_once' ? 'allow_once' : value === 'reject_once' ? 'deny' : undefined
}

// 问卷附带的控制项使用固定英文文案和固定编号尾缀，统一改为界面语言键，由展示层翻译。
function optionLabel(name: string, kind: 'allow_once' | 'deny'): string {
  if (kind === 'deny' && name === 'Cancel') return '取消'
  if (kind === 'deny' && name === 'Reply in chat instead') return '在对话中回复'
  if (kind === 'allow_once' && name === 'Skip') return '跳过'
  if (kind === 'allow_once' && /^Submit \(\d+ selected\)$/u.test(name)) return '提交所选'
  return display(name).slice(0, 300)
}

function optionControl(id: string, name: string, kind: 'allow_once' | 'deny'): 'submit' | 'skip' | undefined {
  if (kind !== 'allow_once') return
  const tail = id.slice(id.lastIndexOf(':') + 1)
  if (name === 'Skip' && (tail === 'skip' || /^_*__control_skip$/u.test(tail))) return 'skip'
  if (/^Submit \(\d+ selected\)$/u.test(name) && (tail === 'done' || /^_*__control_done$/u.test(tail))) return 'submit'
}

/**
 * MiniMax Code 在客户端未声明 elicitation.form 时，用 session/request_permission 承载 ask_user 问卷。
 * 只识别 other 类工具卡且全部选项都带 questionnaire: 前缀的请求；普通权限请求保持原样。
 */
export function questionnairePrompt(p: Frame): AcpPermissionQuestion | undefined {
  const tool = object(p.toolCall)
  if (str(tool.kind) !== 'other') return
  const raw = rows(p.options)
  if (!raw.length || raw.length > MAX_OPTIONS) return
  const options = raw.flatMap((entry) => {
    const id = str(entry.optionId)
    const kind = optionKind(entry.kind)
    if (!id.startsWith(PREFIX) || id.length > 256 || !kind) return []
    const name = str(entry.name).trim()
    const label = optionLabel(name, kind)
    const control = optionControl(id, name, kind)
    return label ? [{ id, label, kind, ...(control ? { control } : {}) }] : []
  })
  if (options.length !== raw.length || new Set(options.map(o => o.id)).size !== options.length) return
  const question = display(str(tool.title).trim())
  if (!question) return
  const detail = rows(tool.content)
    .map(block => str(object(block.content).text) || str(block.text))
    .map(text => display(text.trim()))
    .filter(Boolean)
    .join('\n\n')
  // 多选首步与单选同形。仅原生提交项和递增步骤同时出现时，才合并前一步。
  const id = str(tool.toolCallId)
  const selected = options.some(o => o.control === 'submit') && /:\d+$/u.test(id)
    ? /^(.+) \(Selected: (.+)\)$/u.exec(question) : null
  const answerGroup = selected
    ? { id: id.slice(0, id.lastIndexOf(':')), question: selected[1]!, selected: selected[2]! }
    : { id, question }
  const cancelOptionId = options.find(o => o.kind === 'deny' && o.label === '取消')?.id
  return { answerGroup, cancelOptionId, description: [question, detail].filter(Boolean).join('\n\n').slice(0, 8000), options }
}

const responseRecord = /^\s*<questionnaire-response>[\s\S]*?<\/questionnaire-response>\s*/u

/**
 * MiniMax 把 ask_user 作答写成 <questionnaire-response> XML 加 Q/A 摘要并写入用户消息历史。
 * 仅当整条消息就是完整问卷记录时，还原为问答摘要；其余文本保持原样。
 */
export function questionnaireHistory(raw: string): AgentQuestionRecord | undefined {
  const head = responseRecord.exec(raw)
  if (!head) return
  const lines = raw.slice(head[0].length).split(/\r?\n/u)
  const items: { question: string; answer: string }[] = []
  for (let index = 0; index < lines.length && items.length < 20; index++) {
    const question = /^Q:\s*(.+)$/u.exec(lines[index]!.trim())?.[1]?.trim()
    if (!question) continue
    let next = index + 1
    while (next < lines.length && !lines[next]!.trim()) next++
    const answer = /^A:\s*(.*)$/u.exec(lines[next]?.trim() ?? '')?.[1]?.trim()
    if (answer === undefined) continue
    items.push({
      question: question.replace(MARKDOWN_ESCAPE, '$1').slice(0, 2000),
      answer: answer.replace(MARKDOWN_ESCAPE, '$1').slice(0, 2000),
    })
    index = next
  }
  return items.length ? { items } : undefined
}
