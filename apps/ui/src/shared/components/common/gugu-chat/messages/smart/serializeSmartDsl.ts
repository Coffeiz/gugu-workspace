import type { ObjectKind } from './objectBlock'
import { dslPositions, dslRows, pluralKind } from './chatSmartDsl'

// 设计页和测试样例使用同一个输出器。聊天只读取 DSL。
const rowNames = new Map([...dslRows].map(([name, field]) => [field, name]))

function literal(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(literal).join(',') + ']'
  if (typeof value === 'string' && /^[\p{L}_/%][\p{L}\p{N}_/%:.-]*$/u.test(value)
    && !['true', 'false', 'null'].includes(value)) return value
  return JSON.stringify(value)
}

export function serializeSmartDsl(data: object) {
  const { state, layout } = data as { state?: object; layout?: unknown }
  const output: string[] = []
  function emit(value: unknown, depth: number, row?: string) {
    const fields = { ...value as Record<string, unknown> }
    const type = row ?? String(fields.type)
    delete fields.type
    let header = type
    let first = dslPositions.get(type)
    if (type === 'object' || type === 'object-list') {
      const many = type === 'object-list'
      const kind = fields.kind as ObjectKind
      header = many ? pluralKind(kind) : kind
      first = (kind === 'file' || kind === 'folder' ? 'path' : 'id') + (many ? 's' : '')
      delete fields.kind
      if (fields.density === (many ? 'compact' : 'detail')) delete fields.density
    }
    if (first && fields[first] !== undefined) {
      header += ' ' + literal(fields[first])
      delete fields[first]
    }
    const groups: [string, unknown[]][] = []
    for (const [key, v] of Object.entries(fields)) {
      if (v === undefined) continue
      if (Array.isArray(v) && (rowNames.has(key) || ['children', 'primary', 'secondary', 'header', 'footer'].includes(key))) {
        groups.push([key, v])
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [field, item] of Object.entries(v)) header += ' ' + key + '.' + field + '=' + literal(item)
      } else header += ' ' + key + '=' + literal(v)
    }
    const indent = '  '.repeat(depth)
    output.push(indent + header)
    for (const [key, children] of groups) {
      const name = rowNames.get(key)
      const slot = !name && key !== 'children'
      if (slot) output.push(indent + '  @' + key)
      for (const child of children) emit(child, depth + (slot ? 2 : 1), name)
    }
  }
  if (state && Object.keys(state).length) emit(state, 0, 'state')
  emit(layout, 0)
  return output.join('\n')
}
