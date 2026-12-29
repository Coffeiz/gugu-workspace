import type { Json } from '../models.js'

// 在授权、脱敏、字段投影之后调用。仅开放已登记的查询类及协作类结果。
export function supportsTables(name: string): boolean {
  return name !== 'search_memory' && name !== 'group_context_search' && name !== 'list_pins'
    && (/^(?:list_|get_|search_)|_(?:list|search|get)$/u.test(name)
      || ['agent_read', 'agent_wait', 'agent_create', 'background_task', 'canvas_search_placeable'].includes(name))
}

// 路径中任一层进入交互、授权、正文或原始载荷时，其后代都沿用逐字段格式。
const protectedField = /(?:^|_)(?:schema|approval|permission|permissions|interaction|interactions|confirmation|options|capabilities|response|request|error|failure|body|payload|metadata|raw|data|stdout|stderr|instructions|content_md|numbered_content)(?:_|$)/iu
export function tableField(key: string): boolean {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/u.test(key) && !protectedField.test(key)
}

function cell(value: Json | undefined): string | undefined {
  if (value === null || typeof value === 'boolean') return String(value)
  if (typeof value === 'number') return Number.isFinite(value) ? (Object.is(value, -0) ? '-0' : String(value)) : undefined
  if (typeof value !== 'string' || value.length > 1024) return
  // 引号内使用 JSON 字符串，竖线编码后整行仍可直接按分隔符拆分。
  if (!value || value === "~" || value.trim() !== value || /[|"\\[\]\p{Cc}]/u.test(value)
    || /^(?:true|false|null)$/u.test(value) || !Number.isNaN(Number(value)))
    return JSON.stringify(value).replaceAll('|', '\\u007c')
      .replace(/[\u0085\u2028\u2029]/gu, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  return value
}

type Entry = { keys: string[]; cells: Map<string, string>; budget: number }
function entry(row: Json): Entry | undefined {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return
  const keys = Object.keys(row)
  if (keys.length < 2 || keys.length > 64 || !keys.every(tableField)) return
  const cells = new Map<string, string>()
  let budget = 0
  for (const key of keys) {
    const text = cell(row[key])
    if (text === undefined) return
    budget += key.length + 2 + String(row[key]).length - text.length
    cells.set(key, text)
  }
  return { keys, cells, budget }
}

export type Segment = { start: number; end: number; lines: string[] }

// 单遍分段，保留原下标；至少两个共同字段才能合并，缺字段与 null 严格区分。
export function tableSegments(rows: Json[], label: string, indent: string): Segment[] {
  const segments: Segment[] = []
  if (rows.length < 2) return segments
  let columns = new Set<string>()
  let group: Entry[] = []
  function flush(end: number) {
    const start = end - group.length
    if (group.length >= 2) {
      const keys = [...columns]
      const header = keys.join('|')
      const whole = group.length === rows.length
      const prefix = whole ? indent : indent + '  '
      const title = whole ? label.slice(0, -1) : '[rows@' + (start + 1)
      const savings = group.reduce((sum, r) => sum + r.budget - 2 * (keys.length - r.keys.length), 0)
      if (savings > header.length + (whole ? 3 : title.length + 4)) {
        const lines = [prefix + title + ':' + group.length + ']', prefix + header]
        for (const r of group) lines.push(prefix + keys.map(key => r.cells.get(key) ?? '~').join('|'))
        segments.push({ start, end, lines })
      }
    }
    group = []
    columns = new Set()
  }
  for (let i = 0; i < rows.length; i++) {
    const r = entry(rows[i]!)
    if (!r) { flush(i); continue }
    const common = r.keys.filter(k => columns.has(k)).length
    if (group.length && (common < 2 || columns.size + r.keys.length - common > 64)) flush(i)
    group.push(r)
    for (const key of r.keys) columns.add(key)
  }
  flush(rows.length)
  return segments
}
