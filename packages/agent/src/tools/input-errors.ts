import type { DisplayItem, PreparedToolDefinition } from '../models.js'

type Schema = Record<string, unknown>
interface Issue { path: string; rule: string; message: string }
function object(value: unknown): value is Schema { return value !== null && typeof value === 'object' && !Array.isArray(value) }
function types(schema: Schema): string[] { return typeof schema.type === 'string' ? [schema.type] : Array.isArray(schema.type) ? schema.type.filter((value): value is string => typeof value === 'string') : [] }
function hasType(value: unknown, type: string): boolean {
  if (type === 'null') return value === null
  if (type === 'array') return Array.isArray(value)
  if (type === 'object') return object(value)
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value)
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  return typeof value === type
}
function issue(path: string, rule: string, schema: Schema): Issue {
  const messages: Record<string, string> = {
    required: `缺少必填字段 ${path.split('.').at(-1)}`,
    type: `字段类型应为 ${types(schema).join(' / ') || 'object'}`,
    enum: '字段不在允许范围内', additionalProperties: '包含 schema 未允许的额外字段', pattern: '字段格式不符合要求',
    minimum: `字段不能小于 ${schema.minimum}`, maximum: `字段不能大于 ${schema.maximum}`,
    minLength: `字段长度不能小于 ${schema.minLength}`, maxLength: `字段长度不能大于 ${schema.maxLength}`,
    minItems: `数组元素数量不能少于 ${schema.minItems}`, maxItems: `数组元素数量不能多于 ${schema.maxItems}`,
  }
  return { path: path || '$', rule, message: messages[rule] ?? `字段不符合工具输入约束（${rule}）` }
}
function parameters(tool: PreparedToolDefinition): Schema {
  const fn = tool.schema.function
  return object(fn) && object(fn.parameters) ? fn.parameters : { type: 'object', properties: {} }
}
function branches(schema: Schema, value: unknown): Schema {
  const alternatives = Array.isArray(schema.anyOf) ? schema.anyOf : Array.isArray(schema.oneOf) ? schema.oneOf : null
  if (!alternatives) return schema
  const valid = alternatives.filter(object)
  const candidates = valid.filter(branch => types(branch).some(type => hasType(value, type)))
  const matching = object(value) && candidates.length > 1
    ? candidates.find(branch => object(branch.properties) && Object.keys(branch.properties).some(key => Object.hasOwn(value, key))) ?? candidates[0]
    : candidates[0]
  return matching ? { ...schema, ...matching, anyOf: undefined, oneOf: undefined } : { ...schema, type: [...new Set(valid.flatMap(types))], anyOf: undefined, oneOf: undefined }
}
/** 仅投影已失败输入的公开规则，不作为第二套 dispatch validator。 */
function publicIssues(schema: Schema, value: unknown, path = '', depth = 0): Issue[] {
  if (depth > 24) return [issue(path, 'invalid', schema)]
  const selected = branches(schema, value), expected = types(selected)
  if (expected.length && !expected.some(type => hasType(value, type))) return [issue(path, 'type', selected)]
  const out: Issue[] = []
  if (Object.hasOwn(selected, 'const') && selected.const !== value) out.push(issue(path, 'enum', selected))
  if (Array.isArray(selected.enum) && !selected.enum.some(item => Object.is(item, value))) out.push(issue(path, 'enum', selected))
  if (typeof value === 'string') {
    const size = [...value].length
    if (typeof selected.minLength === 'number' && size < selected.minLength) out.push(issue(path, 'minLength', selected))
    if (typeof selected.maxLength === 'number' && size > selected.maxLength) out.push(issue(path, 'maxLength', selected))
    if (typeof selected.pattern === 'string') {
      try { if (!new RegExp(selected.pattern, 'u').test(value)) out.push(issue(path, 'pattern', selected)) } catch { /* 公开schema的注册期完整校验尚待迁移；本层不展示原始异常。 */ }
    }
  }
  if (typeof value === 'number') {
    if (typeof selected.minimum === 'number' && value < selected.minimum) out.push(issue(path, 'minimum', selected))
    if (typeof selected.maximum === 'number' && value > selected.maximum) out.push(issue(path, 'maximum', selected))
  }
  if (Array.isArray(value)) {
    if (typeof selected.minItems === 'number' && value.length < selected.minItems) out.push(issue(path, 'minItems', selected))
    if (typeof selected.maxItems === 'number' && value.length > selected.maxItems) out.push(issue(path, 'maxItems', selected))
    if (selected.uniqueItems === true && new Set(value.map(item => JSON.stringify(item))).size !== value.length) out.push(issue(path, 'uniqueItems', selected))
    if (object(selected.items)) for (let index = 0; index < value.length; index++) out.push(...publicIssues(selected.items, value[index], path ? `${path}.${index}` : String(index), depth + 1))
  }
  if (object(value)) {
    const properties = object(selected.properties) ? selected.properties : {}
    if (Array.isArray(selected.required)) for (const key of selected.required) {
      if (typeof key === 'string' && Object.hasOwn(properties, key) && !Object.hasOwn(value, key)) out.push(issue(path ? `${path}.${key}` : key, 'required', {}))
    }
    if (selected.additionalProperties === false && Object.keys(value).some(key => !Object.hasOwn(properties, key))) out.push(issue(path, 'additionalProperties', selected))
    for (const [key, child] of Object.entries(properties)) if (object(child) && Object.hasOwn(value, key)) out.push(...publicIssues(child, value[key], path ? `${path}.${key}` : key, depth + 1))
  }
  return out
}
/** Zod path必须沿公开属性/数组遍历；未知键只返回已验证的父路径。 */
function safeLocation(schema: Schema, input: unknown, path: unknown): { path: string; schema: Schema; value: unknown } {
  let current = schema, value = input
  const parts: (string | number)[] = []
  if (Array.isArray(path)) for (const part of path) {
    current = branches(current, value)
    if (typeof part === 'number' && Number.isSafeInteger(part) && part >= 0 && Array.isArray(value) && part < value.length && object(current.items)) {
      parts.push(part); current = current.items; value = value[part]
    } else if (typeof part === 'string' && object(current.properties) && Object.hasOwn(current.properties, part) && object(current.properties[part])) {
      parts.push(part); current = current.properties[part]; value = object(value) ? value[part] : undefined
    } else break
  }
  return { path: parts.join('.'), schema: branches(current, value), value }
}
function projectedIssues(schema: Schema, input: unknown, error?: unknown): Issue[] {
  if (!object(input)) return [{ path: '$', rule: 'type', message: '工具输入必须是 object' }]
  const out = publicIssues(schema, input)
  // 领域校验只投影已知约束和公开路径，不读取原始错误消息或输入值。
  if (!out.length && object(error) && Array.isArray(error.issues)) for (const entry of error.issues) {
    if (!object(entry)) continue
    const location = safeLocation(schema, input, entry.path)
    const code = entry.code
    const constraint = code === 'custom' && object(entry.params) ? entry.params.constraint : undefined
    if (constraint === 'execution_reference') {
      out.push({ path: location.path || '$', rule: 'oneOf', message: 'run_id 和 delivery_id 必须且只能提供一个。' })
      continue
    }
    if (constraint === 'unique_options') {
      out.push({ path: location.path, rule: 'uniqueItems', message: 'option_ids 中有重复选项，请每个选项只提交一次。' })
      continue
    }
    if (constraint === 'unique_targets') {
      out.push({ path: location.path, rule: 'uniqueItems', message: '同一会话的执行编号或同一子任务不能重复。' })
      continue
    }
    if (constraint === 'all_day_time_required' && location.path === 'time') {
      out.push({ path: 'time', rule: 'required', message: 'all_day=false 时必须提供开始时间 time。' })
      continue
    }
    if (constraint === 'all_day_time_forbidden' && (location.path === 'time' || location.path === 'end_time')) {
      out.push({ path: location.path, rule: 'forbidden', message: `all_day=true 时请移除 ${location.path}。` })
      continue
    }
    let rule = 'invalid'
    if (code === 'invalid_type') rule = location.value === undefined ? 'required' : 'type'
    else if (code === 'unrecognized_keys') rule = 'additionalProperties'
    else if (code === 'invalid_value' && Array.isArray(location.schema.enum)) rule = 'enum'
    else if (code === 'invalid_format' && typeof location.schema.pattern === 'string') rule = 'pattern'
    else if (code === 'invalid_union') rule = 'anyOf'
    out.push(issue(location.path, rule, location.schema))
  }
  if (!out.length) out.push(issue('', 'invalid', schema))
  const sorted = out.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)
  return sorted.filter((item, index) => !sorted.slice(0, index).some(previous => previous.path === item.path && previous.rule === item.rule && previous.message === item.message)).slice(0, 5)
}
function hints(schema: Schema, issues: Issue[], input: unknown): string[] {
  const properties = object(schema.properties) ? schema.properties : {}
  const result: string[] = []
  for (const item of issues) {
    if (item.rule === 'pattern' && !item.path.includes('.')) {
      const field = properties[item.path]
      if (object(field) && typeof field.pattern === 'string') result.push(`${item.path} 必须匹配格式：${field.pattern}。`)
      continue
    }
    if (!['type', 'enum'].includes(item.rule) || item.path.includes('.')) continue
    const field = properties[item.path]
    if (!object(field)) continue
    const expected = field.type
    if (['enum', 'type'].includes(item.rule) && Array.isArray(field.enum) && JSON.stringify(field.enum).length <= 180) result.push(`${item.path} 必须是允许的枚举值：${field.enum.join('、')}。`)
    else if (item.rule === 'enum' && typeof field.const === 'string') result.push(`${item.path} 必须为 ${field.const}。`)
    else if (expected === 'array') {
      const example = object(field.items) && Array.isArray(field.items.enum) && field.items.enum.length
        ? `例如 ${JSON.stringify([field.items.enum[0]])}。` : ''
      result.push(`${item.path} 必须是数组，使用方括号包裹元素，不要传对象。${example}`)
    } else if (expected === 'object') result.push(`${item.path} 必须是对象（{...}），不要传数组或字符串。`)
    else if (expected === 'boolean') result.push(`${item.path} 必须是 boolean：使用 true 或 false，不要加引号。`)
    else if (expected === 'string') {
      const bool = object(input) && typeof input[item.path] === 'boolean' ? input[item.path] : null
      result.push(bool !== null ? `${item.path} 必须是字符串；当前传入的是 boolean，请改为带双引号的 "${bool}"，不要传裸 true/false。` : `${item.path} 必须是字符串（JSON string），文本需用双引号；不要传数值或布尔值。`)
    } else if (expected) result.push(`${item.path} 必须是 ${Array.isArray(expected) ? expected.join(' / ') : expected} 类型。`)
  }
  return result
}

/** 工具输入错误的安全投影，不回显原始值。 */
export function invalidInputResult(tool: PreparedToolDefinition, input: unknown, error?: unknown) {
  const schema = parameters(tool), issues = projectedIssues(schema, input, error)
  const details = issues.map(item => {
    const path = item.path.split('.').map(k => /^\d+$/u.test(k) ? Number(k) : k)
    const location = safeLocation(schema, input, path)
    if (item.rule === 'pattern') {
      return item.path && location.path === item.path && typeof location.schema.pattern === 'string'
        ? { ...item, expected: location.schema.pattern } : item
    }
    if (!['type','enum','required'].includes(item.rule)) return item
    if (!item.path || location.path !== item.path) return item
    const field = location.schema
    const value = location.value
    const received = value === undefined ? 'missing' : value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
    const allowed = Array.isArray(field.enum) && field.enum.length <= 16 && JSON.stringify(field.enum).length <= 180
      ? field.enum : undefined
    return { ...item, ...(field.type ? { expected: field.type } : {}), received, ...(allowed ? { allowed } : {}) }
  })
  const missing = issues.filter(item => item.rule === 'required').map(item => item.path)
  const payload: Record<string, unknown> = {
    error: 'tool_input_invalid', tool: tool.name, issues: details,
    _schema_recovery: { needed: true, reason: 'validation_error' },
    usage_hint: '参数不符合工具 schema。先按 issues 修正；缺少无法从上下文确定的必填信息时，先向用户询问。',
    next_action: missing.length ? `请补齐必填字段：${missing.join('、')}。如果当前对话没有提供且无法可靠推断，请先向用户询问，不要提交空参数重试。` : '请根据 issues 修正参数后再调用；不要重复提交相同参数，也不要猜测用户未提供的值。',
  }
  const repair = hints(schema, issues, input)
  const properties = object(schema.properties) ? schema.properties : {}
  if (schema.additionalProperties === false && !schema.patternProperties
    && issues.some(item => item.path === '$' && item.rule === 'additionalProperties')) {
    if (tool.name === 'send_email' && object(input) && Object.hasOwn(input, 'section') && Object.hasOwn(properties, 'sections')) {
      repair.push('邮件分段字段应使用复数 sections，移除单数 section。每段包含 text 和可选的 heading。')
      payload.next_action = '保留原邮件内容，修正为 sections 数组后重新请求确认。不要发送测试邮件来探测参数。'
    }
    const allowed = Object.keys(properties)
    repair.push(allowed.length
      ? `当前工具只接受这些顶层字段：${allowed.join('、')}。请移除列表之外的字段并修正其他报错。`
      : '当前工具不接受顶层字段，请使用空对象。')
  }
  if (tool.name === 'ask_user' && object(input) && (input.kind === 'questions' || Object.hasOwn(input, 'questions'))) {
    const properties = object(schema.properties) ? schema.properties : {}
    if (!Object.hasOwn(properties, 'questions')) {
      repair.push('当前入口每次只能问一道题。请移除 questions，使用 kind: question 或 kind: choice，并填写该题的 title 和 body。')
      payload.next_action = '请改为逐题询问，收到本题回答后再问下一题。'
    } else {
      if (input.kind !== 'questions') repair.push('使用 questions 数组时，将根级 kind 改为 questions（复数）。')
      repair.push('多题调用的根级只接受 kind、title 和 questions。title 是整组问题的简短标题，可以根据题目概括。')
      if (issues.some(item => item.path === 'body' || item.path === 'options' || item.path === 'selection_mode'))
        repair.push('将适用的说明、选项或多选设置放到对应的 questions 元素内。')
      payload.next_action = '请按 issues 和 schema_hints 修正后重试。整组标题可以直接根据题目拟定。'
    }
  }
  if (tool.name === 'note_update' && issues.some(item => item.path.split('.')[0] === 'line_edits')) {
    const field = properties.line_edits
    if (object(field) && typeof field.description === 'string') repair.push(`line_edits：${field.description}`)
    payload.next_action = '全文替换直接使用 markdown；局部修改请先用 note_get 核对原文和版本，按 schema_hints 修正数组。'
  }
  if (tool.name === 'create_project' && issues.some(item => item.path.split('.')[0] === 'stages')) {
    repair.push('stages 使用名称数组 ["开发","上线"]，或对象数组 [{"label":"开发","todos":["接口"]}]；重排现有阶段可带 key。', '请使用扁平数组，不要嵌套数组或继续添加 item/block 包装；保留全部待处理项。')
    payload.next_action = '请按 schema_hints 重建报错数组后再调用；不要重复提交相同参数。'
  }
  if (issues.some(item => { const field = properties[item.path]; return item.rule === 'type' && object(field) && field.type === 'string' && object(input) && typeof input[item.path] === 'boolean' })) payload.next_action = '请按 schema_hints 把布尔值改成对应的字符串后重试，不要再次传入裸 true/false。'
  if (tool.name === 'search_tools')
    payload.next_action = '只传 names 字符串数组，或传 query 并按需附 limit、mcp_server；两种形式不能混用。'
  if (tool.name === 'list_projects' && issues.some(item => item.path === 'status'))
    payload.next_action = 'status 只接受一个状态。仅在确实不限状态时省略；多个指定状态请分别查询。'
  if (repair.length) payload.schema_hints = repair
  return { kind: 'completed', value: payload, successful: false, mutated: false, executed: false } as const
}

// 只加强同一轮运行中连续相同的空查询提示，始终先完成实时授权和检索。
export function repeatedSearchHint(value: unknown, input: unknown,
  history: readonly Pick<DisplayItem, 'kind' | 'runId' | 'toolName' | 'toolInput' | 'toolResult'>[], runId: string): unknown {
  if (!object(value) || value.status !== 'no_match' || !object(input) || typeof input.query !== 'string') return value
  const last = history.findLast(item => item.kind === 'tool' && item.runId === runId
    && item.toolName === 'search_tools' && item.toolResult !== undefined)
  if (!object(last?.toolResult) || last.toolResult.status !== 'no_match' || !object(last.toolInput)) return value
  const normalize = (text: unknown) => typeof text === 'string' ? text.trim().toLowerCase() : ''
  if (normalize(last.toolInput.mcp_server) !== normalize(input.mcp_server)
    || normalize(last.toolInput.query) !== normalize(input.query)) return value
  return { ...value, next_action: '相同检索已经连续无匹配。请立即结束此用途的检索，按任务要求回答，不要继续调用无关工具。' }
}

// 仅比较同一运行中该工具上一次完成的校验结果，不比较或复制用户正文。
export function repeatedInputHint(value: unknown, history: readonly Pick<DisplayItem, 'kind' | 'runId' | 'toolName' | 'toolResult'>[], runId: string): unknown {
  if (!object(value) || value.error !== 'tool_input_invalid' || !Array.isArray(value.issues) || !value.issues.length) return value
  const previous = history.findLast(item => item.kind === 'tool' && item.runId === runId
    && item.toolName === value.tool && item.toolResult !== undefined)?.toolResult
  if (!object(previous) || previous.error !== value.error || !Array.isArray(previous.issues)) return value
  const shape = (issues: unknown[]) => JSON.stringify(issues.map(issue => object(issue) ? [issue.path, issue.rule] : null))
  if (shape(previous.issues) !== shape(value.issues)) return value
  const action = value.tool === 'note_update' && value.issues.some(issue => object(issue) && String(issue.path).split('.')[0] === 'line_edits')
    ? '不要只改行号或重新生成正文。仅全文替换时改用 markdown；局部修改请用 note_get 读取后改用 find_replace，保留 expected_version。'
    : `先查看完整工具定义再修正参数。${value.next_action}`
  return { ...value, next_action: `连续出现相同的参数错误。${action}` }
}

/** 保留业务对象/JSON字符串原类型与原字段，不修改列表或未知提交状态。 */
export function enrichToolError(toolName: string, value: unknown): unknown {
  function enrich(payload: Schema): Schema {
    if (!payload.error) return payload
    const out = { ...payload }
    if (!Object.hasOwn(out, 'tool')) out.tool = toolName
    const unknown = typeof out.error === 'string' && (out.error.startsWith('未知工具') || out.error === 'unknown_tool')
    if (!Object.hasOwn(out, 'usage_hint')) out.usage_hint = unknown ? '工具名是调用协议标识，必须来自本轮提供的工具列表；业务名称应放在工具参数中。' : '工具执行失败。先根据错误信息判断下一步；需要用户补充信息时先询问，不要重复提交相同参数。'
    if (!Object.hasOwn(out, 'next_action')) out.next_action = unknown ? '请按本轮工具列表选择已声明的工具名，并依据该工具 Schema 将业务参数放入 arguments；不要把任务名、对象名称或参数对象当作工具名，也不要原样重试。' : '根据错误信息修正或向用户询问缺失信息；确认没有新信息前不要盲目重试。'
    return out
  }
  if (object(value)) return enrich(value)
  if (typeof value === 'string' && value.trimStart().startsWith('{"error"')) {
    try { const parsed: unknown = JSON.parse(value); if (object(parsed)) return JSON.stringify(enrich(parsed)) } catch { /* 保留非JSON原结果。 */ }
  }
  return value
}
