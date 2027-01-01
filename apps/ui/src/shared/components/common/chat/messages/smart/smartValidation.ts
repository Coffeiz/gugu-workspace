import { resolveSmartIcon } from './smartIcons'
import type { branches } from './smartTree'
import { isSmartColor } from './smartColors'

export type SmartWarning = { kind: 'layout'; line: number; field: string } | { kind: 'icon' | 'color'; line: number } | { kind: 'row'; line: number; hint?: Hint; params?: Record<string, string> }
export type Hint = 'iconHint' | 'svgHint' | 'countHint' | 'syntaxHint' | 'whenHint' | 'referenceHint' | 'gridHint'
  | 'actionHint' | 'idHint' | 'filterHint' | 'sourceHint' | 'bindingHint' | 'sumHint' | 'stateHint'
  | 'rowParentHint' | 'rowRootHint' | 'itemOwnerHint' | 'itemLeafHint'
  | 'jsonHint' | 'fieldHint' | 'requiredHint' | 'typeHint' | 'enumHint' | 'rowValueHint'
  | 'sliderBoundsHint' | 'sliderStepHint' | 'sliderValueHint' | 'progressHint' | 'labelsHint'
  | 'columnsHint' | 'seriesHint' | 'pieHint' | 'pointHint' | 'chartHint' | 'childrenHint' | 'limitHint' | 'filterFormatHint'

// 只携带白名单字段名、约束和围栏内行号，不把原文、异常或输入值交给界面。
export class SmartIssue extends Error {
  constructor(readonly hint: Hint, readonly line?: number, readonly params?: Record<string, string>) {
    super(hint)
  }
}

export const componentId = /^[a-z][a-z0-9_-]{0,39}$/i
export function isSmartNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9
}

type Fields = Record<string, unknown>
type Rule = 'text' | 'number' | 'id' | 'scalar' | 'boolean' | 'group' | 'ids' | 'color' | 'custom' | readonly string[]
type Schema = { fields: Record<string, Rule>; required?: string[] }
const title = { label: 'text', icon: 'text' } as const
const heading = { ...title, detail: 'text' } as const
const measure = { ...title, unit: 'text', bind: 'custom', color: 'color' } as const
const link = { ...title, detail: 'text', action: 'group' } as const

// 在简写展开后校验。数值之间的关系、引用和子项数量由对应组件处理。
const components: Record<keyof typeof branches, Schema> = {
  hero: { fields: {} }, row: { fields: {} }, divider: { fields: {} },
  callout: { fields: { color: 'color', icon: 'text' } },
  collapse: { fields: heading },
  badge: { fields: { label: 'text', color: 'color' }, required: ['label'] },
  avatar: { fields: { label: 'text', color: 'color' }, required: ['label'] },
  svg: { fields: { alt:'text' }, required:['alt'] },
  image: { fields: { src: 'text', alt: 'text' }, required: ['src','alt'] },
  icon: { fields: { name: 'text', color: 'color' }, required: ['name'] },
  ring: { fields: { label:'text', value:'number', max:'number', unit:'text', color:'color' }, required:['label','value'] },
  sparkline: { fields: { values:'custom', labels:'custom', unit:'text', color:'color' }, required:['values'] },
  table: { fields: { ...heading, columns:'custom' }, required:['columns'] },
  stack: { fields: {} },
  section: { fields: heading },
  grid: { fields: { columns: 'custom' } },
  split: { fields: { ratio: 'custom', fixed: 'custom', secondaryWhen: 'group' } },
  panel: { fields: { ...heading, color:'color', height: ['auto','compact','regular','tall'] } },
  toolbar: { fields: { label: 'text', orientation: ['horizontal','vertical'] } },
  text: { fields: { text: 'text', icon: 'text', variant: ['body','title','hint'], color: 'color' }, required: ['text'] },
  metric: { fields: { ...measure, value: 'scalar' }, required: ['label'] },
  progress: { fields: { ...measure, value: 'number', max: 'number' }, required: ['label'] },
  slider: { fields: { ...title, id: 'id', min: 'number', max: 'number', step: 'number', value: 'number', color: 'color' },
    required: ['id','label','min','max','value'] },
  input: { fields: { id: 'id', label: 'text', inputType: ['number','text'], value: 'scalar' }, required: ['id','label','inputType'] },
  button: { fields: { ...title, variant: ['tile','icon','default'], action: 'group' }, required: ['label','action'] },
  chart: { fields: { ...heading, kind: ['bar','line','pie'], labels: 'custom', filter: 'custom', color: 'color', unit: 'text' },
    required: ['kind'] },
  list: { fields: { ...heading, id: 'id', filter: 'custom' } },
  timeline: { fields: { label: 'text' } },
  checklist: { fields: { label: 'text', id: 'id' }, required: ['id'] },
  switch: { fields: { label: 'text', state: 'id', default: 'id' }, required: ['label'] },
  wizard: { fields: { label: 'text' } },
  ranking: { fields: { label: 'text' } },
}
const rows: Record<string, Schema> = {
  'table.row': { fields: { values:'custom' }, required:['values'] },
  'list.item': { fields: { ...link, value: 'number' }, required: ['label'] },
  'timeline.item': { fields: { ...link, when: 'text', status: ['done','current','planned'] }, required: ['label','when'] },
  'checklist.item': { fields: { label: 'text', detail: 'text', checked: 'boolean', value: 'number' }, required: ['label'] },
  'ranking.item': { fields: { label: 'text', scores: 'group' }, required: ['label','scores'] },
  'ranking.criterion': { fields: { id: 'id', weight: 'id', label: 'text' }, required: ['id','weight','label'] },
  'switch.option': { fields: { id: 'id', label: 'text' }, required: ['id','label'] },
  'wizard.step': { fields: { id: 'id', label: 'text', required: 'ids' }, required: ['id','label'] },
  'chart.point': { fields: { label: 'text', value: 'custom', color: 'color' }, required: ['label','value'] },
  'chart.series': { fields: { label: 'text', values: 'custom', color: 'color' }, required: ['label','values'] },
}

function group(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function matches(rule: Rule, value: unknown) {
  switch (rule) {
    case 'text': return typeof value === 'string' && !!value.trim()
    case 'number': return isSmartNumber(value)
    case 'scalar': return typeof value === 'string' || isSmartNumber(value)
    case 'boolean': return typeof value === 'boolean'
    case 'id': return typeof value === 'string' && componentId.test(value)
    case 'ids': return Array.isArray(value) && value.every(key => typeof key === 'string' && componentId.test(key))
    case 'group': return group(value)
    case 'custom':
    case 'color': return true
    default: return typeof value === 'string' && rule.includes(value)
  }
}

const groups: Record<string, string[]> = {
  when: ['state','equals'], secondaryWhen: ['state','equals'], fixed: ['side','width'],
  action: ['type','kind','id','url','platform','state','value'],
  bind: ['type','source','numerator','denominator'], filter: ['source','slider','operator'],
}

const spacing = ['none','xs','sm','md','lg'] as const
const presentation = {
  surface:['none','soft','card','accent'], border:['none','subtle','strong'],
  radius:[...spacing,'full'], padding:spacing, gap:spacing, align:['start','center','end'],
  size:['xs','sm','md','lg','xl','2xl'], weight:['normal','medium','bold'],
} as const

// 权重直接作为网格份数，禁止将模型提供的原始字符串插入 CSS。
export function splitWeights(value: unknown): [number, number] | undefined {
  const pair = typeof value === 'string' && /^([1-9])\s*[:：]\s*([1-9])$/u.exec(value.trim())
  return pair ? [Number(pair[1]), Number(pair[2])] : undefined
}

function validFixed(value: unknown) {
  return group(value) && (value.side === 'primary' || value.side === 'secondary') &&
    (value.width === 'rail' || value.width === 'compact')
}

// 仅生成固定枚举对应的属性。对象引用也走此校验，展示字段不传给文件和业务数据接口。
export function presentationAttributes(node: Fields, ignored: string[]) {
  let attrs = ''
  for (const [field, options] of Object.entries(presentation)) {
    if (!Object.hasOwn(node, field)) continue
    const value = node[field]
    if (!matches(options, value)) {
      ignored.push(field)
      continue
    }
    attrs += ` data-ui-${field}="${value}"`
  }
  return attrs
}
export function isPresentationField(key: string) {
  return key === 'span' || Object.hasOwn(presentation, key)
}

export function validateFields(name: keyof typeof branches, data: Fields, line: number, warnings: SmartWarning[], parent?: Fields) {
  const row = parent ? String(data.type) : ''
  const schema = parent ? rows[name + '.' + row] : components[name]
  if (!schema) throw new SmartIssue('childrenHint', line)
  const { fields, required } = schema
  if (name === 'table' && parent) {
    const values = data.values
    if (Array.isArray(parent.columns) && Array.isArray(values) && values.length !== parent.columns.length) {
      throw new SmartIssue('columnsHint', line, { expected: String(parent.columns.length), actual: String(values.length) })
    }
    if (!Array.isArray(values) || values.some(v => !isSmartNumber(v) && (typeof v !== 'string' || v.length > 320))) {
      throw new SmartIssue('typeHint', line, { field: 'values' })
    }
  }
  if (name === 'list' && row === 'item') {
    for (const [field,target] of [['checked','@checklist'],['when','@timeline'],['status','@timeline'],['scores','@ranking']] as const) {
      if (Object.hasOwn(data,field)) throw new SmartIssue('itemOwnerHint',line,{field,target})
    }
  }
  if (name === 'list' && row && (parent?.filter != null || data.value !== undefined) && !isSmartNumber(data.value)) {
    throw new SmartIssue('rowValueHint', line)
  }
  if (row === 'series') {
    if (parent?.kind === 'pie') throw new SmartIssue('pieHint', line)
    const labels = parent?.labels
    if (!Array.isArray(labels) || !labels.length || labels.length > 40 ||
      labels.some(v => typeof v !== 'string' || !v.trim() || v.length > 80)) throw new SmartIssue('labelsHint')
    if (!Array.isArray(data.values) || data.values.length !== labels.length ||
      data.values.some(v => v !== null && !isSmartNumber(v))) {
      throw new SmartIssue('seriesHint', line, {
        expected: String(labels.length),
        actual: String(Array.isArray(data.values) ? data.values.length : 0),
      })
    }
  }
  if (row === 'point' && data.value !== null && (!isSmartNumber(data.value) || (parent?.kind === 'pie' && data.value < 0))) {
    throw new SmartIssue('pointHint', line)
  }
  for (const field of required ?? []) {
    if (!Object.hasOwn(data, field)) throw new SmartIssue('requiredHint', line, { field })
  }
  for (const [field, value] of Object.entries(data)) {
    if (field === 'type' || (!parent && isPresentationField(field))) continue
    if (!parent && field === 'when') {
      if (!group(value)) throw new SmartIssue('whenHint', line)
    } else {
      // 仅忽略已知展示属性。拼写错误、未知字段和行为字段不能自动放行。
      const supported = Object.hasOwn(fields, field)
      const caption = field === 'label' || field === 'detail'
      if (!parent && ((!supported && ['color','icon','detail','variant','height','orientation'].includes(field)) ||
          (caption && Object.hasOwn(fields, 'detail') && (typeof value !== 'string' || !value.trim() ||
            value.length > (field === 'label' ? 160 : 320))))) {
        warnings.push({kind:'layout', line, field})
        delete data[field]
        continue
      }
      if (!supported) throw new SmartIssue('fieldHint', line, { fields: (parent ? Object.keys(fields) : [...Object.keys(fields),'when',...Object.keys(presentation),'span']).join(', ') })
      const rule = fields[field]!
      if (field === 'icon' && !resolveSmartIcon(value)) {
        warnings.push({kind: 'icon', line})
        delete data.icon
        continue
      }
      // 只允许已知的展示字段恢复默认值。条件、绑定、操作、业务数据仍严格校验。
      if ((name === 'split' && field === 'fixed' && !validFixed(value)) ||
          (['height', 'orientation', 'variant'].includes(field) && !matches(rule, value))) {
        warnings.push({ kind: 'layout', line, field })
        delete data[field]
        continue
      }
      if (!matches(rule, value)) {
        if (rule === 'id') throw new SmartIssue('idHint', line)
        if (Array.isArray(rule)) throw new SmartIssue('enumHint', line, { field, options: rule.join(' / ') })
        throw new SmartIssue('typeHint', line, { field })
      }
      if (rule === 'color' && !isSmartColor(value)) warnings.push({kind: 'color', line})
      if (row && typeof value === 'string') {
        const limit = field === 'detail' ? 320 : field === 'when' ? 80 :
          field === 'label' ? (['option','series','point','criterion'].includes(row) ? 80 : 160) : undefined
        if (limit && value.length > limit) throw new SmartIssue('typeHint', line, { field })
      }
    }
    if (group(value) && Object.hasOwn(groups, field) && Object.keys(value).some(k => !groups[field]!.includes(k))) {
      throw new SmartIssue('typeHint', line, { field })
    }
  }
  if (parent) return
  if (name === 'table') {
    const cols = data.columns
    if (!Array.isArray(cols) || !cols.length || cols.length > 8 ||
        cols.some(v => typeof v !== 'string' || !v.trim() || v.length > 80))
      throw new SmartIssue('typeHint', line, { field:'columns' })
  }
  if (name === 'sparkline') {
    const values = data.values, labels = data.labels
    if (!Array.isArray(values) || values.length < 2 || values.length > 40 || !values.every(isSmartNumber))
      throw new SmartIssue('typeHint', line, { field:'values' })
    if (labels !== undefined && (!Array.isArray(labels) || labels.length !== values.length ||
        labels.some(v => typeof v !== 'string' || !v.trim() || v.length > 80)))
      throw new SmartIssue('typeHint', line, { field:'labels' })
  }
  if (name === 'progress' || name === 'ring') {
    const value = data.value ?? 0
    const max = data.max ?? 100
    if (!isSmartNumber(max) || !isSmartNumber(value) || max <= 0 || value < 0 || value > max)
      throw new SmartIssue('progressHint')
  }
  if (name === 'slider' && isSmartNumber(data.min) && isSmartNumber(data.max) && isSmartNumber(data.value)) {
    if (data.min >= data.max) throw new SmartIssue('sliderBoundsHint')
    const step = data.step ?? 1
    if (!isSmartNumber(step) || step <= 0 || step > data.max - data.min) throw new SmartIssue('sliderStepHint')
    if (data.value < data.min || data.value > data.max) throw new SmartIssue('sliderValueHint')
  }
  if ((name === 'metric' || name === 'progress') && data.value === undefined && data.bind === undefined) {
    throw new SmartIssue('requiredHint', line, { field: 'value / bind' })
  }
  if (name === 'input' && data.value !== undefined && typeof data.value !== (data.inputType === 'text' ? 'string' : 'number')) {
    throw new SmartIssue('typeHint', line, { field: 'value' })
  }
  if (Object.hasOwn(data, 'filter')) {
    const filter = data.filter
    if (!group(filter) || (filter.operator !== 'lte' && filter.operator !== 'gte') ||
      !matches('id', filter[name === 'list' ? 'slider' : 'source'])) throw new SmartIssue('filterFormatHint', line)
  }
  if (Object.hasOwn(data, 'bind')) {
    const bind = data.bind
    if (!group(bind)) {
      if (!matches('id', bind)) throw new SmartIssue('sourceHint', line)
    } else if (bind.type === 'ratio') {
      if (!matches('id', bind.numerator) || !matches('id', bind.denominator) || 'source' in bind)
        throw new SmartIssue('sourceHint', line)
    } else if ((bind.type !== 'count' && bind.type !== 'sum') || !matches('id', bind.source) ||
      'numerator' in bind || 'denominator' in bind) throw new SmartIssue('sourceHint', line)
  }
}

export function checkCount<T>(items: T[] | undefined, field: string, min: number, max: number): asserts items is T[] {
  if (!items || items.length < min || items.length > max) {
    throw new SmartIssue('countHint', undefined, { field, min: String(min), max: String(max) })
  }
}
