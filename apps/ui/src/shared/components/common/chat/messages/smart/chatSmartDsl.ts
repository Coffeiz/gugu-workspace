import { componentId, SmartIssue, type SmartWarning, validateFields } from './smartValidation'
import { i18n } from '@/i18n'
import { escapeHtml } from '@/utils/escapeHtml'
import { renderSmartLayout } from './chatSmartLayout'
import { objectKinds, type ObjectKind } from './objectBlock'
import { branches, type Branches, type SmartNode, type SmartTree } from './smartTree'
import { recoverDisplay } from './smartRecovery'
import { parseLines, scalar, type Line } from './smartSyntax'

type DslFields = Record<string, unknown>
const slots = ['header', 'footer'] as const
type Slot = typeof slots[number]
type RowField = Exclude<keyof Branches, Slot | 'children'>
const dslRows = new Map(Object.entries({
  item: 'items', option: 'options', step: 'steps', point: 'points', series: 'series', criterion: 'criteria',
} satisfies Record<string, RowField>))
// 诊断只使用已知组件名，不回显用户输入。
const rowParents = new Map(Object.entries({
  item: '@list', point: '@chart', series: '@chart', option: '@switch',
  step: '@wizard', criterion: '@ranking', row: '@table',
}))

// 内容按顺序纵向排布的容器：槽位、选项、步骤、折叠区和面板正文。
const flowParents = new Set(['stack', 'section', 'collapse', 'panel'])
type FlowParent = 'stack' | 'section' | 'collapse' | 'panel' | Slot | 'option' | 'step'

function rowIssue(line:Line, parent?:string) {
  const target = rowParents.get(line.content)
  if (!target) return new SmartIssue('childrenHint',line.index)
  const params = { child:'@'+line.content, target, parent:parent ? '@'+parent : '' }
  return new SmartIssue(parent ? 'rowParentHint' : 'rowRootHint',line.index,params)
}

const plurals = {
  project: 'projects', event: 'events', note: 'notes', canvas: 'canvases', sticky: 'stickies',
  client: 'clients', 'scheduled-task': 'scheduled-tasks', skill: 'skills', file: 'files', folder: 'folders',
} satisfies Record<ObjectKind, string>

const references = new Map<string, ObjectKind>(objectKinds.flatMap(kind => [
  [kind, kind], [plurals[kind], kind],
] as const))
const positions = new Map(Object.entries({
  title: 'text', text: 'text', hint: 'text', quote: 'text', highlight: 'text',
  grid: 'columns', icon: 'name', row: 'values', svg:'alt',
} as const))
const structuralKeys = new Set(['children', ...slots, ...dslRows.values()])
const namePattern = /^[a-zA-Z][\w-]*$/u

function isSlot(name: string): name is Slot {
  return slots.some(slot => slot === name)
}

function isComponent(name: string): name is keyof typeof branches {
  return Object.hasOwn(branches, name)
}

function unknownWrapper(name: string) {
  return Boolean(name) && !isComponent(name) && !references.has(name) && !dslRows.has(name) && !isSlot(name) && name !== 'state'
}

function invalidDsl(): never { throw new Error('智能视图语法无效') }

function assign(node: DslFields, key: string, value: unknown) {
  if (!namePattern.test(key) || ['constructor', 'prototype'].includes(key) || Object.hasOwn(node, key)) invalidDsl()
  node[key] = value
}

function readFields(line: Line, node: DslFields, first?: string) {
  const name = line.content
  let named = false
  for (const [index, { key: field, value: v }] of line.args.entries()) {
    if (field) named = true
    else if (named || !node.type) invalidDsl()
    const key = field ?? (index === 0 ? first ?? positions.get(name) ?? 'label'
      : index === 1 && ['metric','progress','point','ring','item'].includes(name) ? 'value'
      : index === 1 && name === 'series' ? 'values' : invalidDsl())
    if (key === 'type' || (node.type && structuralKeys.has(key))) invalidDsl()
    if (key.includes('.')) {
      const [group, field, extra] = key.split('.')
      if (!group || !field || extra !== undefined || !['action', 'bind', 'filter', 'when', 'scores'].includes(group)) invalidDsl()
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
  else {
    if (at <= 0 || at === value.length - 1) return false
    const left = value.slice(0, at), right = value.slice(at + 1)
    const target = right === 'true' || right === 'false' ? right === 'true' : right
    if (key === 'open') action('open-object', { kind: left, id: scalar(right) })
    else if (key === 'set') action('set-state', { state: left, value: target })
    else if (key === 'when' && node.type !== 'item') assign(node, key, { state: left, equals: target })
    else return false
  }
  return true
}

function compileSmartDsl(source: string, partial = false): SmartTree {
  const state: SmartTree['state'] = Object.create(null)
  const lines = new WeakMap<object, number>()
  const warnings = new WeakMap<SmartNode, SmartWarning[]>()
  const plainText = new WeakSet<SmartNode>()
  let recovering = false
  function build(line: Line, parent?: string): SmartNode {
    let node: SmartNode
    try {
      const notices: SmartWarning[] = []
      if (dslRows.has(line.content) || (line.content==='row' && line.args.some(a=>a.key==='values' || (!a.key && Array.isArray(a.value))))) {
        throw rowIssue(line,parent)
      }
      if (!recovering && unknownWrapper(line.content) && line.children.length) {
        const { children, omitted } = recoverDisplay(line, unknownWrapper)
        if (!children.length) throw new SmartIssue('syntaxHint', line.index)
        recovering = true
        try {
          node = { type: 'stack', children: sequence(children, 'stack') }
        } finally { recovering = false }
        notices.push({ kind: 'recovery', line: line.index, omitted })
      } else {
        node = parseComponent(line, notices)
        if (recovering || line.repaired) plainText.add(node)
      }
      if (notices.length) warnings.set(node, notices)
    } catch (error) {
      const issue = error instanceof SmartIssue ? error : new SmartIssue('syntaxHint')
      node = { type: 'invalid', issue }
    }
    lines.set(node, line.index)
    return node
  }

  function parseComponent(line: Line, notices: SmartWarning[]): SmartNode {
    if (/^[{[]/u.test(line.content)) throw new SmartIssue('jsonHint')
    const name = line.content
    const kind = references.get(name)
    if (kind) {
      if (line.children.length) throw rowIssue(line.children[0]!,name)
      const many = name !== kind
      const ref: SmartNode = { type: many ? 'object-list' : 'object', kind }
      readFields(line, ref, (kind === 'file' || kind === 'folder' ? 'path' : 'id') + (many ? 's' : ''))
      return ref
    }
    if (!isComponent(name)) invalidDsl()
    const node: DslFields = { type: name }
    readFields(line, node)
    validateFields(name, node, line.index, notices)
    if (name === 'svg') {
      if (!line.drawing) throw new SmartIssue('svgHint')
      return { ...node, type:name, drawing:line.drawing }
    }
    if (name === 'stack' || name === 'section') {
      return { ...node, type:name, children:sequence(line.children,name) }
    }
    const groups: Partial<Branches> = {}
    const allowed: readonly string[] = branches[name]
    const flow: Line[] = []
    let skipped: SmartIssue | undefined
    for (const child of line.children) {
      if (isSlot(child.content)) {
        const slot = child.content
        if (child.args.length || !allowed.includes(slot) || groups[slot]) throw new SmartIssue('childrenHint', child.index)
        groups[slot] = sequence(child.children,slot)
        continue
      }
      const row = child.content
      // 无法识别的子项行（如漏写括号）只省略该行并提示，容器内其余子项照常渲染。
      if (!row && !allowed.includes('children')) { notices.push({ kind:'row', line:child.index }); continue }
      const field = name === 'table' && row === 'row' ? 'rows' : dslRows.get(row) ?? 'children'
      if (allowed.includes('children')) {
        // 顺序流容器与 section/stack 一致，裸 @item 自动聚合为列表；网格、横排等按单元格排布的容器仍须显式 @list。
        if (flowParents.has(name)) flow.push(child)
        else (groups.children ??= []).push(build(child,name))
      } else {
        const item: DslFields = { type: row }
        // 表格行允许 @row("甲","乙") 位置参数写法，等价于 values: ["甲","乙"]。
        if (name === 'table' && row === 'row' && child.args.length > 0 && child.args.every(a => !a.key && !Array.isArray(a.value))) {
          child.args = [{ value: child.args.map(a => a.value) }]
        }
        // 单个子项的字段或校验问题只省略该子项并带上原因，其余子项照常渲染。
        try {
          if (!allowed.includes(field)) throw rowIssue(child,name)
          try { readFields(child, item) } catch { throw new SmartIssue('syntaxHint', child.index) }
          if (child.children.length && row !== 'step' && row !== 'option') {
            throw new SmartIssue(row === 'item' ? 'itemLeafHint' : 'childrenHint', child.index)
          }
          validateFields(name, item, child.index, notices, node)
        } catch (error) {
          if (!(error instanceof SmartIssue) || (!allowed.includes(field) && !['list','table','chart'].includes(name))) throw error
          skipped ??= error
          notices.push({ kind:'row', line:child.index, hint:error.hint, params:error.params })
          continue
        }
        lines.set(item, child.index)
        if (child.children.length && (row === 'step' || row === 'option')) {
          item.children = sequence(child.children,row)
        }
        delete item.type
        const rows = groups[field] ??= []
        rows.push(item)
      }
    }
    // 没有任何子项可渲染时保留原始错误，让提示指向真实原因而不是“缺少子项”。
    if (skipped && !Object.values(groups).some(group => group?.length)) throw skipped
    if (flow.length) groups.children = sequence(flow,name as FlowParent)
    // 叶子节点不携带分支，保持判别联合的子项约束。
    if (name === 'divider' || name === 'badge' || name === 'avatar' || name === 'image' ||
        name === 'icon' || name === 'ring') return { ...node, type:name }
    return { ...node, ...groups, type: name }
  }

  // 隐式条目逐条走显式 list 的字段、操作和警告校验。仅合并相邻的成功结果，
  // 错行独立显示，不能吞掉同一分区的其他内容，也不能并入带筛选的显式列表。
  function sequence(input:Line[], parent?:FlowParent) {
    const nodes:SmartNode[] = []
    let pending:Extract<SmartNode,{type:'list'}> | undefined
    for (const line of input) {
      if (line.content==='item') {
        const list = build({ content:'list', args:[], index:line.index, children:[line] })
        if (list.type==='list' && list.items && pending?.items) {
          pending.items.push(...list.items)
          const notices = warnings.get(list)
          if (notices) warnings.set(pending,[...(warnings.get(pending) ?? []),...notices])
        } else {
          nodes.push(list)
          pending = list.type==='list' ? list : undefined
        }
        continue
      }
      pending = undefined
      if (parent || line.content!=='state' || line.children.length) {
        nodes.push(build(line,parent))
        continue
      }
      try {
        const additions: DslFields = Object.create(null)
        readFields(line, additions)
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
    }
    return nodes
  }

  const adjustments: number[] = []
  const nodes = sequence(parseLines(source, partial, adjustments))
  if (!nodes.length) invalidDsl()
  const layout: SmartNode = nodes.length === 1 ? nodes[0]! : { type: 'stack', children: nodes }
  if (adjustments.length) {
    const notices = warnings.get(layout) ?? []
    for (const line of adjustments) notices.push({kind:'syntax', line})
    warnings.set(layout, notices)
  }
  return { state, lines, warnings, plainText, layout }
}

export function renderSmartDsl(source: string, partial = false) {
  const t = (key: string, values: Record<string, unknown> = {}) => escapeHtml(i18n.global.t(`smartView.${key}`, values))
  let rootLine: number | undefined
  try {
    const tree = compileSmartDsl(source, partial)
    rootLine = tree.lines.get(tree.layout)
    return renderSmartLayout(tree, t, partial)
  } catch {
    if (partial) return ''
    const message = rootLine ? t('invalidLine', { line: rootLine }) : t('unavailable')
    return `<p class="chat-smart-view-notice">${message}</p>`
  }
}
