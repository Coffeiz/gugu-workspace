import type { SmartNode } from './smartTree'
import { isPresentationField } from './smartValidation'

// 静态短指标可连续排布。条件、绑定和显式外观均保留原有位置。
function simpleMetric(node: SmartNode) {
  return node.type === 'metric' && node.when == null && node.bind == null &&
    !Object.keys(node).some(isPresentationField) && node.value != null &&
    String(node.label).length <= 24 && String(node.value).length + String(node.unit ?? '').length <= 20
}

export function metricGroup(nodes: SmartNode[], parts: string[], start: number) {
  if (!simpleMetric(nodes[start]!)) return
  let end = start + 1
  while (end < nodes.length && simpleMetric(nodes[end]!)) end++
  if (end > start + 1) return {
    html: `<div class="smart-metrics">${parts.slice(start, end).join('')}</div>`,
    end,
  }
}
