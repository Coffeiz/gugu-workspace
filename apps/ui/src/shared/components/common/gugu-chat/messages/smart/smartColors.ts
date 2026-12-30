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
