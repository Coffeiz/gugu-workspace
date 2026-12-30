import { componentId, SmartIssue, validateFields } from './smartValidation'
import { i18n } from '@/i18n'
import { escapeHtml } from '@/utils/escapeHtml'
import { renderSmartLayout } from './chatSmartLayout'
import { objectKinds, type ObjectKind } from './objectBlock'
import { branches, type Branches, type SmartNode, type SmartTree } from './smartTree'

type DslFields = Record<string, unknown>
type Line = { drawing?: string; content: string; index: number; children: Line[] }
const slots = ['primary', 'secondary', 'header', 'footer'] as const
type Slot = typeof slots[number]
type RowField = Exclude<keyof Branches, Slot | 'children'>
const dslRows = new Map(Object.entries({
  item: 'items', option: 'options', step: 'steps', point: 'points', series: 'series', criterion: 'criteria',
} satisfies Record<string, RowField>))
const plurals = {
  project: 'projects', event: 'events', note: 'notes', canvas: 'canvases', sticky: 'stickies',
  client: 'clients', 'scheduled-task': 'scheduled-tasks', skill: 'skills', file: 'files', folder: 'folders',
} satisfies Record<ObjectKind, string>

const references = new Map<string, ObjectKind>(objectKinds.flatMap(kind => [
  [kind, kind], [plurals[kind], kind],
] as const))
const dslPositions = new Map(Object.entries({ section: 'label', grid: 'columns', text: 'text', split: 'ratio' }))
const fieldStart = /^([\w.-]+)\s*=\s*/u
const displayFields = new Set(['label', 'detail', 'text'])
const structuralKeys = new Set(['children', ...slots, ...dslRows.values()])
const namePattern = /^[a-zA-Z][\w-]*$/u

function isSlot(name: string): name is Slot {
  return slots.some(slot => slot === name)
}

function isComponent(name: string): name is keyof typeof branches {
  return Object.hasOwn(branches, name)
}

function invalidDsl(): never { throw new Error('智能视图语法无效') }

function assign(node: DslFields, key: string, value: unknown) {
  if (!namePattern.test(key) || ['constructor', 'prototype'].includes(key) || Object.hasOwn(node, key)) invalidDsl()
  node[key] = value
}

function scalar(token: string): unknown {
  if (token.startsWith('"')) return JSON.parse(token)
  if (token === 'true' || token === 'false') return token === 'true'
  if (token === 'null') return null
  if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/iu.test(token)) return Number(token)
  return token
}

// 仅允许标量和一维数组。双引号内的空格、逗号和转义符不参与分词。
function readFields(source: string, node: DslFields, first?: string) {
  const token = /"(?:\\.|[^"\\])*"|[^\s"[\]{},]+/uy
  let offset = 0
  function space() { while (/\s/u.test(source.charAt(offset))) offset++ }
  function take() {
    space()
    token.lastIndex = offset
    const match = token.exec(source) ?? invalidDsl()
    offset = token.lastIndex
    space()
    return scalar(match[0])
  }
  function value() {
    if (source[offset] !== '[') return take()
    offset++
    space()
    const list = []
    if (source[offset] !== ']') {
      list.push(take())
      while (source[offset] === ',') { offset++; list.push(take()) }
    }
    if (source[offset++] !== ']') invalidDsl()
    space()
    return list
  }
  space()
  while (offset < source.length) {
    const match = fieldStart.exec(source.slice(offset))
    if (match) offset += match[0].length
    const key = match?.[1] ?? first ?? invalidDsl()
    first = undefined
    const start = offset
    let v = value()
    // 仅展示文本可延伸到下一属性。路径、ID、动作和带引号的值仍严格分词。
    if (node.type && displayFields.has(key) && source[start] !== '"' && source[start] !== '[') {
      while (offset < source.length && /\s/u.test(source[offset - 1]!) && !fieldStart.test(source.slice(offset))) {
        if (source[offset] === '"') invalidDsl()
        take()
      }
      v = source.slice(start, offset).trimEnd()
    }
    if (offset < source.length && !/\s/u.test(source[offset - 1]!)) invalidDsl()
    if (key === 'type' || (node.type && structuralKeys.has(key))) invalidDsl()
    if (key.includes('.')) {
      const [group, field, extra] = key.split('.')
      if (!group || !field || extra !== undefined || !['action', 'bind', 'filter', 'fixed', 'when', 'secondaryWhen', 'scores'].includes(group)) invalidDsl()
      if (!Object.hasOwn(node, group)) assign(node, group, Object.create(null))
      const sub = node[group]
      if (!sub || typeof sub !== 'object' || Array.isArray(sub)) invalidDsl()
      assign(sub as DslFields, field, v)
      continue
    }
    if (!node.type || typeof v !== 'string' || !expandField(node, key, v)) assign(node, key, v)
  }
}

function expandField(node: DslFields, key: string, value: string): boolean {
  const at = value.indexOf(':')
  const action = (type: string, args: DslFields) => assign(node, 'action', { type, ...args })
  if (key === 'url') action('open-url', { url: value })
  else if (key === 'toggle') action('toggle-state', { state: value })
  else if (key === 'bind-im') action('bind-im', { platform: value })
  else if (key === 'bind' && value.includes('/')) {
    const [numerator, denominator, extra] = value.split('/')
    if (extra !== undefined) invalidDsl()
    assign(node, key, { type: 'ratio', numerator, denominator })
  } else {
    if (at <= 0 || at === value.length - 1) return false
    const left = value.slice(0, at), right = value.slice(at + 1)
    const target = right === 'true' || right === 'false' ? right === 'true' : right
    if (key === 'open') action('open-object', { kind: left, id: scalar(right) })
    else if (key === 'set') action('set-state', { state: left, value: target })
    else if ((key === 'when' && node.type !== 'item') || key === 'secondaryWhen') {
      assign(node, key, { state: left, equals: target })
    } else if (key === 'fixed') assign(node, key, { side: left, width: right })
    else if (key === 'filter') assign(node, key, { operator: left, [node.type === 'list' ? 'slider' : 'source']: right })
    else if (key === 'bind') assign(node, key, { type: left, source: right })
    else return false
  }
  return true
}

function parseLines(source: string) {
  if (source.length > 24000) invalidDsl()
  const root: Line[] = []
  const groups = [root]
  const records = source.split('\n')
  for (let i = 0; i < records.length; i++) {
    const raw = records[i]!
    const content = raw.trim()
    if (!content || content.startsWith('//')) continue
    const indent = raw.length - raw.trimStart().length
    const level = Math.min(Math.floor(indent / 2), groups.length - 1, 16)
    const ok = indent === level * 2 && !raw.includes('\t')
    const line: Line = { content: ok ? content : '', index: i + 1, children: [] }
    groups[level]!.push(line)
    groups.length = level + 1
    groups.push(line.children)
    // SVG 的缩进只界定源码块，内部由 XML 解析器处理，不占用 DSL 层级。
    if (ok && /^svg(?:\s|$)/u.test(content)) {
      const start = i + 1
      while (i + 1 < records.length) {
        const next = records[i + 1]!
        if (next.trim() && next.length - next.trimStart().length <= indent) break
        i++
      }
      const block = records.slice(start, i + 1)
      if (block.every(row => !row.trim() || row.startsWith(' '.repeat(indent + 2)))) {
        line.drawing = block.map(row => row.slice(indent + 2)).join('\n').trim()
      }
    }
  }
  return root
}

function compileSmartDsl(source: string): SmartTree {
  const state: SmartTree['state'] = Object.create(null)
  const lines = new WeakMap<object, number>()
  const warnings = new WeakMap<SmartNode, number[]>()
  function build(line: Line): SmartNode {
    let node: SmartNode
    try {
      const warningLines: number[] = []
      node = parseComponent(line, warningLines)
      if (warningLines.length) warnings.set(node, warningLines)
    } catch (error) {
      const issue = error instanceof SmartIssue ? error : new SmartIssue(!line.content ? 'indentHint'
        : line.content.startsWith('when=') ? 'whenHint' : 'syntaxHint')
      node = { type: 'invalid', issue }
    }
    lines.set(node, line.index)
    return node
  }

  function parseComponent(line: Line, warningLines: number[]): SmartNode {
    if (/^[{[]/u.test(line.content)) throw new SmartIssue('jsonHint')
    const [, name = '', args = ''] = /^when=[a-z][\w-]*:\S+$/iu.test(line.content)
      ? ['', 'stack', line.content]
      : /^([\w-]+)(?:\s+(.*))?$/u.exec(line.content) ?? invalidDsl()
    const kind = references.get(name)
    if (kind) {
      if (line.children.length) throw new SmartIssue('childrenHint', line.children[0]!.index)
      const many = name !== kind
      const ref: SmartNode = { type: many ? 'object-list' : 'object', kind }
      readFields(args, ref, (kind === 'file' || kind === 'folder' ? 'path' : 'id') + (many ? 's' : ''))
      return ref
    }
    if (!isComponent(name)) invalidDsl()
    const node: DslFields = { type: name }
    try {
      readFields(args, node, dslPositions.get(name))
    } catch (error) {
      // 只有标题本身坏掉时保留子树，不能把带条件的内容意外展开。
      if (name !== 'section' || /(?:^|\s)when\b/u.test(args)) throw error
      delete node.label
    }
    validateFields(name, node, line.index, warningLines)
    if (name === 'svg') {
      if (!line.drawing) throw new SmartIssue('svgHint')
      return { ...node, type:name, drawing:line.drawing }
    }
    const groups: Partial<Branches> = {}
    const allowed: readonly string[] = branches[name]
    for (const child of line.children) {
      if (child.content.startsWith('@')) {
        const slot = child.content.slice(1)
        if (!isSlot(slot) || !allowed.includes(slot) || groups[slot]) throw new SmartIssue('childrenHint', child.index)
        groups[slot] = child.children.map(build)
        continue
      }
      const [, row = '', params = ''] = /^(\w+)(?:\s+(.*))?$/u.exec(child.content) ?? []
      const field = name === 'table' && row === 'row' ? 'rows' : dslRows.get(row) ?? 'children'
      if (!allowed.includes(field)) throw new SmartIssue('childrenHint', child.index)
      if (field === 'children') {
        const children = groups.children ??= []
        children.push(build(child))
      } else {
        const item: DslFields = { type: row }
        try { readFields(params, item) } catch { throw new SmartIssue('syntaxHint', child.index) }
        validateFields(name, item, child.index, warningLines, node)
        lines.set(item, child.index)
        if (child.children.length) {
          if (row !== 'step' && row !== 'option') throw new SmartIssue('childrenHint', child.children[0]!.index)
          item.children = child.children.map(build)
        }
        delete item.type
        const rows = groups[field] ??= []
        rows.push(item)
      }
    }
    // 叶子节点不携带分支，保持判别联合的子项约束。
    if (name === 'divider' || name === 'badge' || name === 'avatar' || name === 'image' ||
        name === 'icon' || name === 'ring' || name === 'sparkline') return { ...node, type:name }
    return { ...node, ...groups, type: name }
  }

  const nodes: SmartNode[] = []
  for (const line of parseLines(source)) {
    if (/^state\s/u.test(line.content) && !line.children.length) {
      try {
        const additions: DslFields = Object.create(null)
        readFields(line.content.slice(5), additions)
        const entries = Object.entries(additions)
        if (entries.length + Object.keys(state).length > 16) invalidDsl()
        // 整行通过校验后再写入，避免半条声明影响后续组件。
        const checked: SmartTree['state'] = Object.create(null)
        for (const [key, value] of entries) {
          if (!componentId.test(key) || Object.hasOwn(state, key) ||
            !(typeof value === 'boolean' || typeof value === 'string' && value.length <= 80)) invalidDsl()
          checked[key] = value
        }
        Object.assign(state, checked)
      } catch {
        nodes.push({ type: 'invalid', issue: new SmartIssue('stateHint', line.index) })
      }
    } else nodes.push(build(line))
  }
  if (!nodes.length) invalidDsl()
  return { state, lines, warnings, layout: nodes.length === 1 ? nodes[0]! : { type: 'stack', children: nodes } }
}

export function renderSmartDsl(source: string, partial = false) {
  const t = (key: string, values: Record<string, unknown> = {}) => escapeHtml(i18n.global.t(`smartView.${key}`, values))
  let rootLine: number | undefined
  try {
    const tree = compileSmartDsl(source)
    rootLine = tree.lines.get(tree.layout)
    return renderSmartLayout(tree, t, partial)
  } catch {
    if (partial) return ''
    const message = rootLine ? t('invalidLine', { line: rootLine }) : t('unavailable')
    return `<p class="chat-smart-view-notice">${message}</p>`
  }
}
