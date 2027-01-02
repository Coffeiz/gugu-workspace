import { isPresentationField } from './smartValidation'
import type { Line } from './smartSyntax'

// 只复制展示数据，再交回正常编译器校验。未知包装不解释参数、不提升权限，
// 已知但不支持恢复的组件整棵跳过，尤其不能穿透条件、选项或操作。
const containers = new Set(['stack', 'section', 'grid', 'row', 'panel', 'header', 'footer', 'collapse', 'hero', 'callout'])
const leaves = new Set(['text', 'title', 'quote', 'hint', 'highlight', 'metric', 'progress', 'ring', 'badge', 'divider'])
const collectionRows = new Map([
  ['list', ['item']], ['table', ['row']], ['chart', ['point', 'series']],
])
const displayFields = new Set([
  'label', 'detail', 'text', 'source', 'unit', 'value', 'max', 'color', 'icon', 'columns', 'height', 'ratio',
])

function safeFields(line: Line) {
  return line.args.every(({ key }) => {
    if (!key || displayFields.has(key) || isPresentationField(key)) return true
    if (line.content === 'chart') return ['kind', 'compact', 'labels'].includes(key)
    if (line.content === 'row' || line.content === 'series') return key === 'values'
    return line.content === 'list' && (key === 'id' || key === 'density')
  })
}

export function recoverDisplay(root: Line, unknownWrapper: (name: string) => boolean) {
  const omitted = new Set<number>()
  function skip(line: Line): Line[] {
    omitted.add(line.index)
    return []
  }
  function visit(line: Line, depth: number, allowedRows?: string[]): Line[] {
    const { content, children, args } = line
    if (!content || depth > 6 || children.length > 24 || !safeFields(line)) return skip(line)
    if (allowedRows && !allowedRows.includes(content)) return skip(line)
    if (allowedRows || content === 'item' || leaves.has(content)) return children.length ? skip(line) : [line]
    const rows = collectionRows.get(content)
    const wrapper = unknownWrapper(content)
    if (!rows && !wrapper && !containers.has(content)) return skip(line)
    if (!children.length) return wrapper ? skip(line) : []
    const body = children.flatMap(child => visit(child, depth + 1, rows))
    if (!body.length) return []
    if (wrapper) return body
    if (rows || content === 'section') {
      return [{ ...line, args: args.filter(arg => arg.key !== 'id'), children: body }]
    }
    return [{ content: 'stack', index: line.index, args: [], children: body }]
  }
  return { children: visit(root, 0), omitted: [...omitted] }
}
