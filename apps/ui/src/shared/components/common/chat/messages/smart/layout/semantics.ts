import { metricGroup } from '../smartMetrics'
import type { SmartNode } from '../smartTree'
import { isPresentationField } from '../smartValidation'

/** 只在无条件、无显式外观的列内识别独立尾项，保留原始校验深度和控件注册顺序。 */
function canSplitColumn(node: SmartNode) {
  return (node.type === 'stack' || node.type === 'section') && movable(node)
}

function movable(node: SmartNode) {
  return node.when == null && !Object.keys(node).some(isPresentationField)
}

export function horizontalTimeline(node: Extract<SmartNode, { type: 'timeline' }>) {
  const items = node.items ?? []
  if (node.orientation === 'vertical' || items.length < 2 || items.length > 5) return false
  return node.orientation === 'horizontal' || items.every(item =>
    String(item.when).length <= 16 && String(item.label).length <= 16 && String(item.detail ?? '').length <= 28)
}

// 提前标注可跨列项，在流式收尾改变父级时保持控件自身的标记稳定。
export function autoSpan(node: SmartNode) {
  return (node.type === 'switch' || (node.type === 'timeline' && horizontalTimeline(node))) && movable(node)
}

function ratioGroup(a: SmartNode, b: SmartNode, result: SmartNode) {
  if (a.type !== 'input' || b.type !== 'input' || result.type !== 'metric') return false
  const bind = result.bind as { type?: unknown; numerator?: unknown; denominator?: unknown } | undefined
  return a.inputType === 'number' && b.inputType === 'number' && bind?.type === 'ratio'
    && a.id !== b.id && [a.id,b.id].includes(bind.numerator) && [a.id,b.id].includes(bind.denominator)
}

function filterGroup(slider: SmartNode, value: SmartNode, list: SmartNode, total: SmartNode) {
  const filter = list.filter as { slider?: unknown } | undefined
  const bind = total.bind as { type?: unknown; source?: unknown } | undefined
  return slider.type === 'slider' && value.type === 'metric' && value.bind === slider.id
    && list.type === 'list' && filter?.slider === slider.id && total.type === 'metric'
    && bind?.type === 'count' && bind.source === list.id
}

type Role = 'card' | 'compact' | 'resource' | 'independent' | 'wide' | 'sequence'
type Unit = { role: Role; html: string; flow?: string }
export type Group = {
  kind?: 'inline' | 'row' | 'stack' | 'section' | 'grid'
  heading?: string
  column?: boolean
  columns?: number
  ordered?: boolean
}

function role(node: SmartNode): Role {
  if (!movable(node)) return 'sequence'
  if (node.type === 'object' || node.type === 'object-list') {
    if (node.kind === 'file' || node.kind === 'folder') return 'resource'
    return (node.density ?? (node.type === 'object' ? 'detail' : 'compact')) === 'compact' ? 'compact' : 'card'
  }
  if (autoSpan(node)) return 'wide'
  if (node.type === 'ring' || node.type === 'chart') return 'independent'
  return 'sequence'
}

export function columnContext(group: Group, node: SmartNode, count: number) {
  return (group.columns === 2 || (group.column && group.kind === 'stack' && count === 1)) && canSplitColumn(node)
}

function wrap(html: string, columns = 1) {
  return `<div class="chat-smart-layout" data-columns="${columns}">${html}</div>`
}

// 在完成原树的深度、引用数和依赖校验后组合展示单元。只读节点，不复制或重新注册控件。
function units(nodes: SmartNode[], parts: string[], group: Group) {
  const result: Unit[] = []
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!
    let html = parts[i]!
    let flow: string | undefined
    let type = role(node)
    const next = nodes[i + 1]
    const free = group.kind !== 'grid' && group.kind !== 'row' && !group.ordered
    const metrics = group.kind !== 'grid' && metricGroup(nodes, parts, i)
    if (metrics) {
      html = metrics.html
      i = metrics.end - 1
    } else if (free && next && type === 'card' && role(next) === 'compact' && next.kind === node.kind) {
      const compact = parts[++i]!
      // 仅在直接进入双列流时展开软组。独立使用时仍由自己的网格适配宽度。
      flow = html + compact.replace(/^<([a-z0-9]+)/, '<$1 data-flow-follow')
      html = wrap(html + compact, 2)
    } else if (free && type === 'resource') {
      let end = i + 1
      while (end < nodes.length && role(nodes[end]!) === 'resource') end++
      if (end > i + 1) {
        html = `<div class="smart-resources">${parts.slice(i, end).join('')}</div>`
        i = end - 1
      }
    } else if (node.type === 'input' && i + 2 < nodes.length && ratioGroup(node, nodes[i+1]!, nodes[i+2]!)
        && nodes.slice(i,i+3).every(movable)) {
      html = `<div class="smart-ratio" data-ui-span="2"><div>${parts.slice(i,i+3).join('')}</div></div>`
      i += 2
      type = 'wide'
    } else if (node.type === 'slider' && i + 3 < nodes.length && filterGroup(node,nodes[i+1]!,nodes[i+2]!,nodes[i+3]!)
        && nodes.slice(i,i+4).every(movable)) {
      html = `<div class="smart-filter-group">${parts.slice(i,i+4).join('')}</div>`
      i += 3
    }
    result.push({ role: type, html, flow })
  }
  return result
}

export function layoutGroup(nodes: SmartNode[], parts: string[], group: Group, partial: boolean) {
  if (!parts.length) return ''
  if (group.kind === 'inline') return parts.join('')
  const blocks = partial ? parts.map(html => ({ role:'sequence' as Role, html })) : units(nodes, parts, group)
  const html = blocks.map(block => block.html)
  const flow = blocks.map((block: Unit) => block.flow ?? block.html)
  if (group.kind === 'row') return html.join('')
  const cards = blocks.every(block => block.role === 'card' || block.role === 'independent')
  // 标题和第一组不可拆。透明包装可展开；连续的阅读内容和紧凑列表保持原顺序。
  if (group.column && group.kind === 'stack' && (nodes.length === 1 || cards)) return flow.join('')
  let end = blocks.length
  if (group.column && !(group.kind === 'section' && cards)) {
    while (end > 1 && ['wide','resource','independent'].includes(blocks[end-1]!.role)) end--
  }
  // 分区内相邻的独立卡片可以成组，文本、条件与其他语义块会中断这一段。
  const adaptive = group.kind === 'section' && !group.ordered
  const auto = adaptive && cards && end > 1
  const content = (auto ? flow : html).slice(0, end)
  if (adaptive && !auto) {
    for (let stop = end; stop > 0;) {
      let start = stop
      while (start > 0 && blocks[start-1]!.role === 'card') start--
      if (stop - start > 1) content.splice(start, stop-start, wrap(flow.slice(start, stop).join(''), 2))
      stop = start - 1
    }
  }
  const body = wrap(content.join(''), auto ? 2 : group.columns)
  const head = group.kind === 'section'
    ? `<section class="chat-smart-section">${group.heading}${body}</section>` : body
  return head + html.slice(end).join('')
}
