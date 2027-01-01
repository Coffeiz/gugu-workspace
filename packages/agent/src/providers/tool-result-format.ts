import { quotaPercent, resetDuration, windowDuration } from '@gugu/model-gateway/providers/usage-quota'
import { discoveryText } from '../tools/meta/parameter-summary.js'
import { tableSegments, supportsTables, tableField } from './tool-table.js'
import { stableJson, textFence } from '@gugu/model-gateway/projection'
import { numberedContent, physicalLines } from '../shared/physical-lines.js'
import type { CanonicalMessage, Json } from '../models.js'
import { canonicalAgentToolName, filterConfiguredAgentTools } from '../tools/configuration.js'

type Fields = Record<string, Json>
function object(value: Json | undefined): Fields | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

function noteDetail(value: Json): Json {
  const row = object(value)
  if (!row || typeof row.content_md !== 'string' || !row.content_md) return value
  const { content_plain, preview, ...detail } = row
  return detail
}

function numberedNoteDetail(value: Json): Json {
  const row = object(value)
  if (!row || typeof row.content_md !== 'string') return value
  // 旧历史可能同时保存了旧版行号视图，始终以原文生成唯一的展示正文。
  const { content_md, numbered_content, content_plain, preview, ...metadata } = row
  return { ...metadata, content: numberedContent(physicalLines(content_md)) }
}

// 旧会话的任务回执可能包含内部计时快照。只处理回执字段，保留命令输出和日志原文。
function shellReceipt(fields: Fields): Fields {
  const { run_id, tool_call_id, max_runtime_seconds, idle_timeout_seconds, ...task } = fields
  return task
}

// 仅投影本次查询记录的时间。历史重放不能用当前时钟重新计算。
function usageFields(fields: Fields): Fields {
  const { items, ...meta } = fields
  if (!Array.isArray(items)) return fields
  const now = typeof meta.queried_at === 'string' ? Date.parse(meta.queried_at) : NaN
  const rows = items.map(item => {
    const row = object(item)
    if (!row) return item
    const { usage, ...out } = row
    for (const key of ['expired', 'refreshing', 'failed']) if (out[key] === false) delete out[key]
    const data = object(usage)
    if (!data) return out
    if (data.type === 'balance' && Array.isArray(data.wallets)) return { ...out, wallets: data.wallets }
    if (data.type !== 'quota' || !Array.isArray(data.groups)) return row
    const credits = object(data.credits)
    if (credits?.unlimited === true) out.credits = 'unlimited'
    else if (credits?.balance != null) out.credits = credits.balance
    else if (typeof credits?.has_credits === 'boolean') out.has_credits = credits.has_credits
    if (data.reset_credits != null) out.reset_credits = data.reset_credits
    const windows: Fields[] = []
    for (const group of data.groups) {
      const g = object(group)
      if (!g || !Array.isArray(g.windows) || typeof g.name !== 'string') return row
      for (const window of g.windows) {
        const w = object(window)
        if (!w || typeof w.window_minutes !== 'number' || typeof w.remaining_percent !== 'number') return row
        const entry: Fields = {}
        if (g.name.toLowerCase() !== row.driver || data.groups.length > 1) entry.group = g.name
        entry.window = windowDuration(w.window_minutes)
        entry.remaining = quotaPercent(w.remaining_percent)
        if (w.disabled) entry.disabled = true
        if (typeof w.reset_at === 'string' && Number.isFinite(Date.parse(w.reset_at))) {
          if (Number.isFinite(now)) entry.reset_in = resetDuration(w.reset_at, now)
          entry.reset_at = w.reset_at
        }
        windows.push(entry)
      }
    }
    if (windows.length) out.windows = windows
    return out
  })
  const single = rows.length === 1 && object(rows[0])
  return single ? { ...single, ...meta } : { ...meta, items: rows }
}

// 按工具和明确的路径裁剪。批量子项、外部工具和业务正文中的同名字段有独立含义。
function visibleFields(name: string, fields: Fields, failed: boolean, outcome: string): Fields {
  const result = name === 'shell' || name === 'background_task' ? shellReceipt(fields) : { ...fields }
  if (name === 'image_search') {
    delete result.request_id
    if (Array.isArray(result.results)) result.results = result.results.map(item => {
      const row = object(item)
      return row ? Object.fromEntries(Object.entries(row).filter(([key, value]) =>
        ['title', 'source_url', 'image_url', 'snippet', 'width', 'height', 'similarity'].includes(key) && value != null)) : {}
    })
  }
  if (name === 'send_item' && failed) {
    if (result.code === result.error_code) delete result.error_code
    if (result.error === result.message) delete result.message
  }
  if (result.success === !failed) delete result.success
  if (result.ok === !failed) delete result.ok
  if (result.status === outcome) delete result.status
  if (result.pending === true && outcome === 'waiting') {
    delete result.pending
    delete result.interaction_id
  }
  if (result.error) {
    if (result.tool === name) delete result.tool
    delete result._schema_recovery
  }
  if (name === 'use_skill') delete result._capability_usage
  if (name === 'shell') {
    delete result.scope
    delete result.network_access
  }
  if (name === 'background_task' && Array.isArray(result.items)) {
    result.items = result.items.map(item => {
      const row = object(item)
      return row ? shellReceipt(row) : item
    })
  }
  if (name === 'create_project' && Array.isArray(result.stage_details) && Array.isArray(result.stages)) {
    const stages = result.stages
    if (stages.length === result.stage_details.length && result.stage_details.every((item, i) => object(item)?.label === stages[i]))
      delete result.stages
  }
  if (name === 'note_get' && result.node) result.node = numberedNoteDetail(result.node)
  if (['note_create', 'note_update', 'note_restore'].includes(name) && result.note) result.note = noteDetail(result.note)
  if (name === 'note_search' && Array.isArray(result.matches)) result.matches = result.matches.map(numberedNoteDetail)
  if ((name === 'get_upcoming' || name === 'list_recent_attachments') && Array.isArray(result.items) && result.count === result.items.length)
    delete result.count
  if (name === 'global_search' && typeof result.query === 'string' && Array.isArray(result.queries) && result.queries.includes(result.query))
    delete result.query
  if (name === 'group_context_search' && typeof result.keyword === 'string' && Array.isArray(result.queries) && result.queries.includes(result.keyword))
    delete result.keyword
  if (name === 'list_mail') {
    if (Array.isArray(result.accounts) && !result.accounts.length) delete result.accounts
    else if (Array.isArray(result.accounts) && Array.isArray(result.items) && !result.items.length) delete result.items
    if (Array.isArray(result.unavailable_accounts) && !result.unavailable_accounts.length) delete result.unavailable_accounts
    if (result.marked_read === 0) delete result.marked_read
    if (result.mark_read_failed === 0) delete result.mark_read_failed
  }
  return result
}

// 在显式栈上展开外部对象，限制缩进，避免异常嵌套耗尽调用栈或放大输出。
function render(root: Json, label: string, lines: string[], tables = false): void {
  const stack: { value: Json; label: string; depth: number; eligible: boolean; lines?: string[] }[] = [{ value: root, label, depth: 0, eligible: tables }]
  while (stack.length) {
    const frame = stack.pop()!
    if (frame.lines) {
      for (const line of frame.lines) lines.push(line)
      continue
    }
    const { value, label, depth, eligible } = frame
    const indent = '  '.repeat(Math.min(depth, 16))
    const prefix = label ? indent + label : ''
    if (value === null || typeof value !== 'object') {
      scalar(value, prefix, lines)
      continue
    }
    const segments = eligible && Array.isArray(value) && label ? tableSegments(value, label, indent) : []
    if (Array.isArray(value) && segments[0]?.end === value.length && segments[0].start === 0) {
      for (const line of segments[0].lines) lines.push(line)
      continue
    }
    const entries = Object.entries(value).filter(([, field]) => field !== undefined)
    if (!entries.length && prefix) lines.push(prefix + (Array.isArray(value) ? '[]' : '{}'))
    if (entries.length && prefix) lines.push(prefix)
    for (let i = entries.length - 1; i >= 0; i--) {
      const segment = segments.at(-1)
      if (segment?.end === i + 1) {
        stack.push({ ...frame, lines: segment.lines })
        segments.pop()
        i = segment.start
        continue
      }
      const [key, field] = entries[i]!
      const name = Array.isArray(value) ? String(i + 1) : key.replace(/[\[\]\r\n]/gu, encodeURIComponent)
      stack.push({ value: field, label: '[' + name + ']', depth: label ? depth + 1 : depth,
        eligible: eligible && (Array.isArray(value) || tableField(key)) })
    }
  }
}

function scalar(value: Json, prefix: string, lines: string[]): void {
  if (typeof value === 'string' && (/[\r\n]/u.test(value) || /\[(stdout|stderr)\]$/u.test(prefix) && value)) {
    const fence = textFence(value)
    lines.push(prefix, fence, value + (value.endsWith('\n') ? '' : '\n') + fence)
    return
  }
  lines.push(prefix + (value === '' ? '""' : String(value)))
}

// 只展开协作工具的成功协议外壳。嵌套业务 data、第三方工具和错误详情保持原样。
const collaborationTools = new Set(['agent_usage', 'agent_create', 'agent_list', 'agent_read', 'agent_send',
  'agent_wait', 'agent_cancel', 'agent_respond', 'agent_set'])

export function formatReceiptFields(fields: Record<string, unknown>): string {
  const lines: string[] = []
  render(fields as Fields, '', lines)
  return lines.join('\n')
}

// 仅拆分带稳定原序号的批量结果。原有 errors、乱序及复杂行交给普通分段渲染。
function batchSummary(fields: Fields): string[] | undefined {
  if (!Array.isArray(fields.results) || fields.results.length < 2 || Object.hasOwn(fields, 'errors')) return
  const errors: Fields = {}
  const results: Fields[] = []
  for (const [i, item] of fields.results.entries()) {
    const row = object(item)
    if (!row || row.index !== i + 1 || typeof row.status !== 'string') return
    if (row.status !== 'failed' && row.status !== 'unknown' && row.status !== 'error') {
      results.push(row)
      continue
    }
    const summary = { ...row }
    const detail: Fields = {}
    for (const key of ['error', 'message', 'failure', 'error_code', 'retryable']) {
      if (!Object.hasOwn(row, key)) continue
      detail[key] = row[key]!
      delete summary[key]
    }
    if (Object.keys(detail).length) errors[String(i + 1)] = detail
    results.push(summary)
  }
  if (!Object.keys(errors).length) return
  const segment = tableSegments(results, '[results]', '')[0]
  if (segment?.start !== 0 || segment.end !== results.length) return
  const lines: string[] = []
  render({ ...fields, results, errors }, '', lines, true)
  return lines
}

// 只在模型请求中解释交互协议。题目标签必须来自同一个调用，不能从相邻卡片推测。
function questionDefinitions(input: Json | undefined): Json[] {
  if (typeof input === 'string') {
    try { input = JSON.parse(input) as Json } catch { return [] }
  }
  const questions = object(input)?.questions
  return Array.isArray(questions) ? questions : []
}

function answerFields(answer: Fields, options?: Json): Fields {
  const { option_id, selected_option_ids, option_ids, custom_answer, text, value, ...rest } = answer
  const ids = selected_option_ids ?? option_ids ?? (option_id == null || option_id === '__custom_reply__' ? [] : [option_id])
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) return answer
  // 含分隔符的 ID 保留逐项编号，避免误读成多个选项。
  if (ids.length) rest.option_ids = ids.some(id => /[,\r\n]/u.test(id)) ? ids : ids.join(',')
  let label = text
  if (typeof text === 'string' && typeof custom_answer === 'string' && text.endsWith('\n' + custom_answer))
    label = text.slice(0, -custom_answer.length - 1)
  if (label == null && ids.length && Array.isArray(options)) {
    const labels = ids.map(id => object(options.find(item => object(item)?.id === id))?.label)
    if (labels.every(item => typeof item === 'string')) label = labels.join('、')
  }
  if (label != null && (ids.length || label !== custom_answer)) rest.text = label
  if (custom_answer != null) rest.custom_answer = custom_answer
  if (value != null && value !== option_id && value !== custom_answer && value !== text &&
    !(Array.isArray(value) && value.length === ids.length && value.every((id, i) => id === ids[i]))) rest.value = value
  return rest
}

function askUserFields(fields: Fields, input: Json | undefined, failed: boolean): Fields {
  const { interaction_id, prompt_id, ...receipt } = fields
  const result = object(receipt.value)
  if (!result || (result.kind !== 'choice' && result.kind !== 'question')) return receipt
  const { prompt_id: prompt, ...detail } = result
  if (failed || receipt.status !== 'answered' || (detail.status !== 'selected' && detail.status !== 'answered'))
    return { ...receipt, value: detail }
  const { status, value, ...metadata } = receipt
  const { status: selection, answers, ...answer } = detail
  if (!Array.isArray(answers)) return { ...metadata, ...answerFields(answer) }
  const questions = questionDefinitions(input)
  return { ...metadata, answers: answers.map(item => {
    const row = object(item)
    if (!row) return item
    const question = object(questions.find(q => object(q)?.id === row.question_id))
    return answerFields(row, question?.options)
  }) }
}

function projectText(name: string, content: Json, isError: boolean, hostProjected = false, model?: { discovered: Map<string, string>; input?: Json }) {
  const discovered = model?.discovered
  name = canonicalAgentToolName(name)
  const builtin = !name.startsWith('mcp_') && filterConfiguredAgentTools([name]).length > 0
  let value = content
  if (typeof content === 'string') {
    try {
      value = JSON.parse(content) as Json
      // 旧联系人错误在写入历史前曾多序列化一次。
      if (isError && (name === 'create_contact' || name === 'update_contact') && typeof value === 'string' && value.startsWith('{"error"'))
        value = JSON.parse(value) as Json
    } catch { /* 纯文本原样作为字段值 */ }
  }
  const fields = object(value)
  const failed = isError || !!fields?.error || (builtin && (fields?.ok === false || fields?.success === false))
  if (name === 'search_tools' && !failed && fields) {
    const results = fields.results
    if (discovered && Array.isArray(results)) for (const item of results) {
      const entry = object(item)
      const schema = object(entry?.schema)
      if (typeof entry?.name === 'string' && schema)
        discovered.set(entry.name, stableJson(schema))
    }
    return { content: JSON.stringify(Array.isArray(results)
      ? { ...fields, results: results.map(discoveryText) } : fields) }
  }
  const askUser = model && builtin && name === 'ask_user'
  const projected = askUser && fields ? askUserFields(fields, model.input, failed) : fields
  const state = builtin && fields?.pending === true ? 'waiting'
    : fields?.status ?? (name === 'send_item' && fields?.delivery_status === 'partial' ? 'partial' : undefined)
  const outcome = typeof state === 'string' && (['partial', 'unknown', 'cancelled', 'waiting', 'deferred'].includes(state)
    || askUser && ['expired', 'aborted', 'failed', 'error'].includes(state))
    ? state : failed ? 'error' : 'success'
  const lines = ['[tool_result]' + name + ' · ' + outcome]
  const payload = !failed && collaborationTools.has(name) && fields?.ok === true && Object.keys(fields).length === 2
    ? object(fields.data) : undefined
  const visible = name === 'agent_usage' && builtin && !failed && fields
    ? usageFields(payload ?? fields)
    : payload ?? (projected && builtin ? visibleFields(name, projected, failed, outcome) : value)
  const tables = (builtin || hostProjected) && !failed && supportsTables(name)
    && state !== 'failed' && state !== 'error' && fields?.success !== false && fields?.ok !== false
    && fields?.delivery_status !== 'failed' && fields?.delivery_status !== 'unknown'
    && (outcome === 'success' || outcome === 'partial')
  render(visible, fields ? '' : Array.isArray(value) ? '[items]' : '[value]', lines, tables)
  const batch = tables && object(visible)
  if (batch && outcome === 'partial') {
    const compact = batchSummary(batch)
    if (compact && compact.join('\n').length < lines.slice(1).join('\n').length)
      return { content: [lines[0], ...compact].join('\n') }
  }
  return { content: lines.join('\n'), ...(failed ? { is_error: true } : {}) }
}

/** 入口已校验业务原名和可见字段。与模型上下文共享状态判定，避免重复解析文本。 */
export function projectToolResult(name: string, value: unknown) {
  const result = projectText(name, value as Json, false, true)
  return { text: result.content, isError: result.is_error === true }
}

export function formatToolResult(name: string, content: string, isError: boolean): string {
  return projectText(name, content, isError).content
}

/** 只改变模型投影中的文本，保留历史 JSON、原生媒体块和工具调用关联。 */
export function formatToolResults(messages: readonly CanonicalMessage[]): CanonicalMessage[] {
  const calls = new Map<string, Fields>()
  // 保留历史事件和消息边界。只有同轮结果已经携带完全相同的契约时，才把事件投影成引用。
  const discovered = new Map<string, string>()
  function projectCall(id: Json | undefined, name: Json | undefined, content: Json, isError: boolean) {
    const call = calls.get(String(id))
    return projectText(String(name ?? call?.name ?? 'tool'), content, isError, false,
      { discovered, input: call?.arguments ?? call?.input })
  }
  return messages.map(message => {
    if (message.role === 'assistant') discovered.clear()
    if (message.role === 'tool' && typeof message.content === 'string') {
      return { ...message, ...projectCall(message.tool_call_id, message.tool_name ?? message.name,
        message.content, message.is_error === true) }
    }
    if (!Array.isArray(message.content)) return message
    return { ...message, content: message.content.map(value => {
      const block = object(value)
      if (!block) return value
      if ((block.type === 'tool_call' || block.type === 'tool_use') && typeof block.id === 'string' && typeof block.name === 'string')
        calls.set(block.id, block)
      if (block.type === 'tool-schema' && typeof block.tool_name === 'string' && block.schema
        && discovered.get(block.tool_name) === stableJson(block.schema))
        return { type: 'text', text: '工具定义见本轮 search_tools 回执，工具名：' + block.tool_name }
      if (block.type !== 'tool_result') return value
      const id = block.tool_call_id ?? block.tool_use_id
      const toolName = typeof block.tool_name === 'string' ? block.tool_name : undefined
      if (!Array.isArray(block.content))
        return { ...block, ...projectCall(id, toolName, block.content ?? '', block.is_error === true) }
      const name = toolName ?? String(calls.get(String(id))?.name ?? 'tool')
      // 媒体引用由宿主重新授权和还原，只为文字说明添加字段标记。
      return { ...block, content: block.content.map(item => {
        const part = object(item)
        if (part?.type !== 'text' || typeof part.text !== 'string') return item
        return { ...part, text: projectText(name ?? 'tool', { text: part.text }, block.is_error === true).content }
      }) }
    }) }
  })
}
