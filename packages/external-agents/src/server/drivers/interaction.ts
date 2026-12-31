import { display } from './tools.js'
import { randomUUID } from 'node:crypto'
import type { Answer, ExternalInteraction } from '../../shared/ui.js'
import { object, rows, str, type Frame } from '../rpc.js'
import type { AcpPermissionQuestion } from './acp/providers.js'

export function interaction(
  method: string,
  p: Frame,
  previousTarget?: string,
  permissionQuestion?: (p: Frame) => AcpPermissionQuestion | undefined,
) {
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
  const asked = acp && permissionQuestion ? permissionQuestion(p) : undefined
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
  const workbuddy = /^mcp__([a-zA-Z0-9-]{1,64})__([a-zA-Z0-9_-]{1,100})$/.exec(str(raw.toolName))
  const operation = str(object(raw.params).tool_name)
  const label = workbuddy ? [workbuddy[1] === 'gugu' ? '咕咕 MCP' : 'MCP · ' + workbuddy[1],
    workbuddy[2] === 'gugu_search_tools' ? '查询工具' : workbuddy[2] === 'gugu_call_tool' && /^[a-z_]{1,80}$/.test(operation)
      ? '调用 ' + operation : workbuddy[2]].join(' · ') : ''
  const target = acp ? display(scope || label || str(tool.title).trim() || previousTarget || '') : mcp
    ? '咕咕 MCP'
    : str(p.command) || str(p.grantRoot) || str(object(p.toolCall).title) || str(p.cwd)
  const mayAllow = acp
    ? !!target && !!str(allow?.optionId) && options.filter(o => o.optionId === allow?.optionId).length === 1
    : !!target && (!Array.isArray(p.availableDecisions) || p.availableDecisions.includes('accept'))
  const prompt: Omit<ExternalInteraction, 'deliveryId'> = asked
    ? {
        requestId: randomUUID(),
        createdAt: new Date().toISOString(),
        kind: 'question',
        title: '需要回答',
        description: asked.description,
        options: asked.options,
      }
    : {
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
        options: question || form
          ? undefined
          : [
              ...(mayAllow ? [{ id: 'allow', label: '仅本次允许', kind: 'allow_once' as const }] : []),
              { id: 'deny', label: '拒绝', kind: 'deny' },
            ],
      }
  function reply(payload: Answer, expired = false): Frame {
    if (asked) {
      if (expired) {
        const cancel = asked.options.find(o => o.kind === 'deny')
        return { outcome: cancel ? { outcome: 'selected', optionId: cancel.id } : { outcome: 'cancelled' } }
      }
      if (!asked.options.some(o => o.id === payload?.optionId)) throw new Error()
      return { outcome: { outcome: 'selected', optionId: payload.optionId } }
    }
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

// 原生授权只放行本轮桥的两个入口。标题、命令文本和业务参数均不能证明工具身份。
export function bridgePermission(driver: string, method: string, p: Frame) {
  const meta = (name: unknown) => name === 'gugu_search_tools' || name === 'gugu_call_tool'
  if (driver === 'codex') {
    const info = object(p._meta)
    const fields = object(p.requestedSchema).properties
    return method === 'mcpServer/elicitation/request' && p.serverName === 'gugu' && p.mode === 'form' &&
      info.codex_approval_kind === 'mcp_tool_call' && meta(info.tool_name) &&
      fields === object(fields) && Object.keys(object(fields)).length === 0
  }
  if (method !== 'session/request_permission') return false
  const tool = object(p.toolCall)
  const raw = object(tool.rawInput)
  if (driver === 'workbuddy')
    return !tool.kind && Object.keys(raw).every(k => k === 'toolName' || k === 'params') &&
      (raw.toolName === 'mcp__gugu__gugu_search_tools' || raw.toolName === 'mcp__gugu__gugu_call_tool')
  if (driver === 'antigravity') {
    const args = object(tool.args)
    return tool.kind === 'execute' && raw.ServerName === 'gugu' && meta(raw.ToolName) &&
      args.ServerName === raw.ServerName && args.ToolName === raw.ToolName &&
      [args, raw].every(data => Object.keys(data).every(k => ['ServerName', 'ToolName', 'Arguments'].includes(k)))
  }
  return false
}
