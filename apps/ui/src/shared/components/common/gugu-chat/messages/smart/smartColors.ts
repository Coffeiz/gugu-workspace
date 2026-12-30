import { extractProjectAccent, PROJECT_COLOR_OPTIONS } from '@/utils/projectColors'

// 模型只能选择名称，实际颜色由项目色板和主题令牌提供。
const colors = new Map<string, string>([
  ['accent', 'var(--action-primary)'],
  ['info', 'var(--status-info)'],
  ['success', 'var(--status-success)'],
  ['warning', 'var(--status-warning)'],
  ['danger', 'var(--status-danger)'],
])
for (const { key, value } of PROJECT_COLOR_OPTIONS) colors.set(key, extractProjectAccent(value))

// SVG 作为独立图片预览，不能直接继承页面的 CSS 变量。
const svgTokens = new Map([...colors,
  ['primary','var(--content-primary)'] as const, ['secondary','var(--content-secondary)'] as const,
  ['card','var(--surface-card-solid)'] as const, ['soft','var(--surface-soft)'] as const,
])
export function smartPaint(key: string, style?: CSSStyleDeclaration) {
  const value = svgTokens.get(key)
  if (!style || !value?.startsWith('var(')) return value
  return style.getPropertyValue(value.slice(4,-1)).trim() || undefined
}

export const smartColorNames = [...colors.keys()].join(' / ')

export function isSmartColor(value: unknown): value is string {
  return typeof value === 'string' && colors.has(value)
}

export function colorAttribute(value: unknown) {
  return isSmartColor(value) ? ` data-smart-color="${value}"` : ''
}

export function applySmartColors(root: HTMLElement) {
  for (const node of root.querySelectorAll<HTMLElement>('.chat-smart-layout-view [data-smart-color]')) {
    const color = colors.get(node.dataset.smartColor!)
    if (color) node.style.setProperty('--smart-view-color', color)
  }
}

// 按原始数据顺序分色。先保留显式颜色，超过色板容量后才循环。
export function chartColors(requested: unknown[]) {
  const reserved = new Set(requested.filter(isSmartColor))
  const keys = PROJECT_COLOR_OPTIONS.map(option => option.key)
  const order = [...keys.filter(key => !reserved.has(key)), ...keys.filter(key => reserved.has(key))]
  let index = 0
  return requested.map(value => isSmartColor(value) ? value : order[index++ % order.length]!)
}
