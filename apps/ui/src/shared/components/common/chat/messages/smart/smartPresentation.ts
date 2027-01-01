import type { RichText } from './smartText'
import { resolveSmartIcon } from './smartIcons'
import type { SmartNode } from './smartTree'
import type { Hint, SmartWarning } from './smartValidation'

export function iconSlot(value: unknown) {
  const name = resolveSmartIcon(value)
  return name ? `<span class="chat-smart-icon" data-smart-icon="${name}" aria-hidden="true"></span>` : ''
}

// 标题使用所在组件的语义标签。所有文字都经过转义，不接收模型生成的 HTML。
export function smartHeading(node: SmartNode, rich: RichText, tag: 'h4' | 'figcaption' | 'caption' | 'summary' = 'h4', fallback = '') {
  const label = typeof node.label === 'string' ? rich(node.label, 'label', 160, node, tag === 'summary') : fallback
  const detail = typeof node.detail === 'string' ? rich(node.detail, 'detail', 320, node, tag === 'summary') : ''
  if (!label && !detail) return ''
  const arrow = tag === 'summary' ? '<span data-smart-chevron aria-hidden="true"></span>' : ''
  const description = detail ? `<span class="smart-heading-detail">${detail}</span>` : ''
  return `<${tag} class="smart-heading">${arrow}<span class="smart-heading-copy">${iconSlot(node.icon)}${label}${description}</span></${tag}>`
}

// 诊断来自已转义的翻译文本，仅包含白名单字段与行号。原生 details 支持触屏、键盘和无脚本预览。
export function smartNotice(kind: 'error' | 'warning', reason: Hint | SmartWarning['kind'][], summary: string, message: string, lost = kind === 'error') {
  const label = lost ? `<b>${summary}</b>` : ''
  return `<details class="smart-diagnostic" data-smart-${kind}="${Array.isArray(reason) ? reason.join(' ') : reason}"><summary title="${summary}" aria-label="${summary}"><span aria-hidden="true">!</span>${label}</summary><div>${message}</div></details>`
}
