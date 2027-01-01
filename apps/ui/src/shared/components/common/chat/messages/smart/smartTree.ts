import type { SmartIssue, SmartWarning } from './smartValidation'
import type { ObjectKind } from './objectBlock'

// 解析器负责树结构。模型提供的属性值仍需在渲染时校验，不能直接当作可信数据。
export type Branches = {
  children: SmartNode[]
  header: SmartNode[]
  footer: SmartNode[]
  options: { id?: unknown; label?: unknown; children?: SmartNode[] }[]
  steps: { id?: unknown; label?: unknown; required?: unknown; children?: SmartNode[] }[]
  items: {
    label?: unknown; detail?: unknown; icon?: unknown; value?: unknown; action?: unknown
    when?: unknown; status?: unknown; scores?: unknown; checked?: unknown
  }[]
  points: { label?: unknown; value?: unknown; color?: unknown }[]
  series: { label?: unknown; values?: unknown; color?: unknown }[]
  rows: { values?: unknown }[]
  criteria: { id?: unknown; label?: unknown; weight?: unknown }[]
}

// 同一份定义限制 DSL 子项归属和渲染端可读取的分支。流式输入可能尚未提供子项。
export const branches = {
  hero: ['children'], row: ['children'], callout: ['children'], collapse: ['children'], table: ['rows'],
  svg: [], divider: [], image: [], icon: [], badge: [], avatar: [], ring: [],
  stack: ['children'], grid: ['children'], section: ['children'], toolbar: ['children'],
  panel: ['header', 'children', 'footer'],
  switch: ['options'], wizard: ['steps'], ranking: ['criteria', 'items'],
  list: ['items'], checklist: ['items'], timeline: ['items'], chart: ['points', 'series'],
  title: [], text: [], hint: [], quote: [], highlight: [],
  metric: [], progress: [], slider: [], input: [], button: [],
} as const satisfies Record<string, readonly (keyof Branches)[]>

type Component = keyof typeof branches
export type SmartStateValue = boolean | string
type Attributes = Partial<Record<
  'surface' | 'border' | 'radius' | 'gap' | 'padding' | 'align' | 'size' | 'weight' | 'span'
  | 'src' | 'alt' | 'name' | 'values' | 'when' | 'bind' | 'filter' | 'id' | 'icon' | 'label' | 'color' | 'unit' | 'value' | 'variant'
  | 'detail' | 'source' | 'text' | 'columns' | 'height' | 'orientation'
  | 'action' | 'state' | 'default' | 'min' | 'max' | 'step' | 'inputType' | 'labels' | 'compact' | 'kind', unknown>>

export type SmartNode = Attributes & (
  | { [K in Component]: { type: K } & (K extends 'svg' ? { drawing: string } : K extends 'list' ? { density?: 'compact' | 'detail' } : unknown) & Partial<Pick<Branches, typeof branches[K][number]>> }[Component]
  | { type: 'object' | 'object-list'; kind: ObjectKind; density?: unknown }
  | { type: 'invalid'; issue: SmartIssue }
)

export type SmartTree = {
  layout: SmartNode
  state: Record<string, SmartStateValue>
  lines: WeakMap<object, number>
  plainText: WeakSet<SmartNode>
  warnings: WeakMap<SmartNode, SmartWarning[]>
}
