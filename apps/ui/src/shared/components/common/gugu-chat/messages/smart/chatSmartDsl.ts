import { i18n } from '@/i18n'
import { escapeHtml } from '@/utils/escapeHtml'
import { renderSmartLayout } from './chatSmartLayout'
import { objectKinds, type ObjectKind } from './objectBlock'

type DslFields = Record<string, unknown>
type Line = { content: string; index: number; children: Line[] }
export const dslRows = new Map(Object.entries({
  item: 'items', option: 'options', step: 'steps', point: 'points', series: 'series', criterion: 'criteria',
}))
const plurals = {
  project: 'projects', event: 'events', note: 'notes', canvas: 'canvases', sticky: 'stickies',
  client: 'clients', 'scheduled-task': 'scheduled-tasks', skill: 'skills', file: 'files', folder: 'folders',
} satisfies Record<ObjectKind, string>

export function pluralKind(kind: ObjectKind) {
  return plurals[kind]
}

const references = new Map<string, ObjectKind>(objectKinds.flatMap(kind => [
  [kind, kind], [pluralKind(kind), kind],
] as const))
export const dslPositions = new Map(Object.entries({ section: 'label', grid: 'columns', text: 'text', split: 'ratio' }))
const fieldStart = /^([\w.-]+)\s*=\s*/u
const displayFields = new Set(['label', 'detail', 'text'])
const structuralKeys = new Set(['children', 'primary', 'secondary', 'header', 'footer', ...dslRows.values()])
const namePattern = /^[a-zA-Z][\w-]*$/u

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

const containers = new Set(['panel', 'grid', 'section', 'stack', 'toolbar', 'option', 'step'])
const allowedRows = new Map(Object.entries({
  timeline: ['items'], list: ['items'], checklist: ['items'], chart: ['points', 'series'],
  ranking: ['criteria', 'items'], switch: ['options'], wizard: ['steps'],
}))

function parseLines(source: string) {
  if (source.length > 24000) invalidDsl()
  const root: Line[] = []
  const groups = [root]
  for (const [i, raw] of source.split('\n').entries()) {
    const content = raw.trim()
    if (!content || content.startsWith('//')) continue
    const indent = raw.length - raw.trimStart().length
    const level = Math.min(Math.floor(indent / 2), groups.length - 1, 16)
    const ok = indent === level * 2 && !raw.includes('\t')
    const line: Line = { content: ok ? content : '', index: i + 1, children: [] }
    groups[level]!.push(line)
    groups.length = level + 1
    groups.push(line.children)
  }
  return root
}

export function compileSmartDsl(source: string) {
  const state: DslFields = Object.create(null)
  const lines = new WeakMap<object, number>()
  function build(line: Line): DslFields {
    try {
      const conditional = /^when=[a-z][\w-]*:\S+$/iu.test(line.content)
      const [, name = '', args = ''] = conditional
        ? ['', 'stack', line.content]
        : /^([\w-]+)(?:\s+(.*))?$/u.exec(line.content) ?? invalidDsl()
      const kind = references.get(name)
      const many = name !== kind
      const node: DslFields = { type: kind ? many ? 'object-list' : 'object' : name }
      if (kind) {
        node.kind = kind
        const field = (kind === 'file' || kind === 'folder' ? 'path' : 'id') + (many ? 's' : '')
        readFields(args, node, field)
      } else {
        if (name === 'object' || name === 'object-list') invalidDsl()
        try {
          readFields(args, node, dslPositions.get(name))
        } catch (error) {
          // 只有标题本身坏掉时保留子树，不能把带条件的内容意外展开。
          if (name !== 'section' || /(?:^|\s)when\b/u.test(args)) throw error
          delete node.label
        }
      }
      for (const child of line.children) {
        if (child.content.startsWith('@')) {
          const slot = child.content.slice(1)
          if (!(name === 'panel' && ['header', 'footer'].includes(slot)
            || name === 'split' && ['primary', 'secondary'].includes(slot))) invalidDsl()
          assign(node, slot, child.children.map(build))
          continue
        }
        const value = build(child)
        const row = dslRows.get(String(value.type))
        if (row && !allowedRows.get(name)?.includes(row)) invalidDsl()
        if (!row && !containers.has(name)) invalidDsl()
        const field = row ?? 'children'
        if (row) delete value.type
        if (!Object.hasOwn(node, field)) node[field] = []
        const list = node[field]
        if (!Array.isArray(list)) invalidDsl()
        list.push(value)
      }
      lines.set(node, line.index)
      return node
    } catch {
      const failed = { type: 'invalid', issue: !line.content ? 'indentHint'
        : line.content.startsWith('when=') ? 'whenHint' : 'syntaxHint' }
      lines.set(failed, line.index)
      return failed
    }
  }
  const nodes: DslFields[] = []
  for (const line of parseLines(source)) {
    if (/^state\s/u.test(line.content) && !line.children.length) {
      try {
        const additions: DslFields = Object.create(null)
        readFields(line.content.slice(5), additions)
        const keys = Object.keys(additions)
        if (keys.length + Object.keys(state).length > 16 || keys.some(key =>
          !/^[a-z][a-z0-9_-]{0,39}$/i.test(key) || Object.hasOwn(state, key) ||
          !(typeof additions[key] === 'boolean' || typeof additions[key] === 'string' && additions[key].length <= 80))) invalidDsl()
        Object.assign(state, additions)
      } catch {
        nodes.push(build({ ...line, content: '' }))
      }
    } else nodes.push(build(line))
  }
  if (!nodes.length) invalidDsl()
  return { state, lines, layout: nodes.length === 1 ? nodes[0]! : { type: 'stack', children: nodes } }
}

export function renderSmartDsl(source: string, partial = false) {
  const t = (key: string, values: Record<string, unknown> = {}) => escapeHtml(i18n.global.t(`smartView.${key}`, values))
  let rootLine: number | undefined
  try {
    const { layout, state, lines } = compileSmartDsl(source)
    rootLine = lines.get(layout)
    return renderSmartLayout(layout, t, state, lines, partial)
  } catch {
    if (partial) return ''
    const message = rootLine ? t('invalidLine', { line: rootLine }) : t('unavailable')
    return `<p class="chat-smart-view-notice">${message}</p>`
  }
}
