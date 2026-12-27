import { display } from './tools.js'
import { randomUUID } from 'node:crypto'
import type { Answer, ExternalInteraction } from '../../shared/ui.js'
import { object, rows, str, type Frame } from '../rpc.js'

export function interaction(method: string, p: Frame, previousTarget?: string) {
  const ask =
    method === 'item/tool/call' &&
    p.tool === 'ask_user' &&
    !p.namespace &&
    !!str(object(p.arguments).question).trim()
  const question = method === 'item/tool/requestUserInput' || ask
  const form = method === 'elicitation/create'
  const mcp =
    method === 'mcpServer/elicitation/request' &&
    p.serverName === 'gugu' &&
    p.mode === 'form' &&
    !Object.keys(object(object(p.requestedSchema).properties)).length
  const acp = method === 'session/request_permission'
  const file = method === 'item/fileChange/requestApproval'
  const item = rows(p.questions)[0]
  const schema = object(p.requestedSchema)
  const fields = Object.entries(object(schema.properties))
  const key = fields[0]?.[0] ?? ''
  const field = object(fields[0]?.[1])
  if (
    form &&
    (fields.length !== 1 ||
      !key ||
      field.type !== 'string' ||
      field.format === 'password' ||
      field.writeOnly ||
      field.secret ||
      p.mode === 'url')
  )
    return
  if (question && !ask && (!item || !str(item.id) || rows(p.questions).length !== 1 || item.isSecret)) return
  if (!mcp && !form && !question && !acp && !file && method !== 'item/commandExecution/requestApproval') return
  const options = rows(p.options)
  const allow = options.find((o) => o.kind === 'allow_once')
  const deny = options.find((o) => o.kind === 'reject_once')
  const tool = object(p.toolCall)
  const raw = object(tool.rawInput)
  const scope = [raw.command, raw.CommandLine, raw.url, raw.file_path, raw.path, raw.AbsolutePath, raw.TargetFile]
    .map(value => str(value).trim()).filter(Boolean).join(' · ')
  const target = acp ? display(scope || str(tool.title).trim() || previousTarget || '') : mcp
    ? '咕咕 MCP'
    : str(p.command) || str(p.grantRoot) || str(object(p.toolCall).title) || str(p.cwd)
  const mayAllow = acp
    ? !!target && !!str(allow?.optionId) && options.filter(o => o.optionId === allow?.optionId).length === 1
    : !!target && (!Array.isArray(p.availableDecisions) || p.availableDecisions.includes('accept'))
  const prompt: Omit<ExternalInteraction, 'deliveryId'> = {
    requestId: randomUUID(),
    createdAt: new Date().toISOString(),
    kind: question || form ? 'question' : 'permission',
    title: question || form ? '需要回答' : file ? '请求修改文件' : '请求执行操作',
    risk: question || form ? undefined : 'high',
    target,
    description: [
      str(object(p.arguments).question) ||
        str(item?.question) ||
        str(p.message) ||
        str(p.reason) ||
        (acp && !mayAllow ? '无法核实操作范围或客户端未提供单次许可，只能拒绝。' : '请核对操作范围，仅本次有效。'),
      ...rows(item?.options).map((o) => str(o.label)),
    ].join(' '),
    options: [
      ...(mayAllow ? [{ id: 'allow', label: '仅本次允许', kind: 'allow_once' as const }] : []),
      { id: 'deny', label: '拒绝', kind: 'deny' },
    ],
  }
  function reply(payload: Answer, expired = false): Frame {
    if (question || form) {
      const value = str(payload?.answer).trim()
      if (!expired && (!value || value.length > 8000)) throw new Error()
      if (ask) return { success: !expired, contentItems: expired ? [] : [{ type: 'inputText', text: value }] }
      if (form) return expired ? { action: 'decline' } : { action: 'accept', content: { [key]: value } }
      return { answers: expired ? {} : { [str(item?.id)]: { answers: [value] } } }
    }
    const yes = !expired && payload?.optionId === 'allow' && mayAllow
    if (!expired && !yes && payload?.optionId !== 'deny') throw new Error()
    if (mcp) return yes ? { action: 'accept', content: {} } : { action: 'decline' }
    const choice = yes ? allow : deny
    if (acp)
      return { outcome: choice ? { outcome: 'selected', optionId: choice.optionId } : { outcome: 'cancelled' } }
    return { decision: yes ? 'accept' : 'decline' }
  }
  return { prompt, reply }
}

// agy 在结束当前轮次时，可能将单题留在待回答的工具卡上。仅接受已知的单选格式。
export function pendingQuestion(update: Frame) {
  if (update.name !== 'ask_question' || update.status !== 'pending' || !str(update.toolCallId)) return
  const fields = rows(object(update.rawInput).questions)
  const field = fields[0]
  if (fields.length !== 1 || !field || field.is_multi_select || field.isSecret || !str(field.question).trim())
    return
  const options = field.options
  if (!Array.isArray(options) || !options.every((o) => typeof o === 'string')) return
  return interaction('item/tool/requestUserInput', {
    questions: [
      {
        id: 'question',
        question: field.question,
        options: options.map((label) => ({ label })),
      },
    ],
  })
}
