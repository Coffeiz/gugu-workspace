import type { Component } from 'vue'

export const smartViewIcons = new Map([
  ['calendar-blank','navigation.calendar'], ['clock','admin.time'], ['info','status.info'],
  ['check','status.check-circle'], ['warning','status.warning'], ['user','user.default'],
  ['ri-apps-line', 'navigation.apps'],
  ['ri-trello-line', 'navigation.projects'],
  ['ri-calendar-event-line', 'navigation.calendar'],
  ['ri-time-line', 'navigation.schedules'],
  ['ri-list-unordered', 'action.list'],
  ['ri-sort-asc', 'action.sort'],
  ['ri-search-line', 'action.search'],
  ['ri-information-line', 'status.info'],
  ['ri-checkbox-circle-line', 'status.check-circle'],
  ['ri-error-warning-line', 'status.warning'],
])

// 模型只能选择内置图标或合法的 Remix Icon 名称；别名在生成 HTML 前归一，绝不直接插入用户输入。
const aliases = new Map([['success','check'], ['error','warning']])
const REMIX_ICON_PATTERN = /^ri-[a-z0-9]+(?:-[a-z0-9]+)*$/
let remixIconsPromise: Promise<Record<string, unknown>> | null = null

export const iconExamples = 'check, warning, info, clock, calendar-blank, map-pin, trend-up, user, ri-* (Remix Icon)'

export function isRemixIconName(name: string) {
  return REMIX_ICON_PATTERN.test(name)
}

export function toRemixExportName(name: string) {
  return name.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('')
}

export function resolveSmartIcon(value: unknown) {
  if (typeof value !== 'string') return
  const name = aliases.get(value.trim()) ?? value.trim()
  if (smartViewIcons.has(name) || name === 'map-pin' || name === 'trend-up') return name
  if (REMIX_ICON_PATTERN.test(name)) return name
}

export async function loadSmartRemixIcon(name: string): Promise<Component | undefined> {
  if (!REMIX_ICON_PATTERN.test(name)) return undefined
  remixIconsPromise ??= import('@remixicon/vue')
  const icons = await remixIconsPromise
  const exportName = toRemixExportName(name)
  if (!Object.prototype.hasOwnProperty.call(icons, exportName)) return undefined
  const component = icons[exportName]
  return component && (typeof component === 'object' || typeof component === 'function')
    ? component as Component
    : undefined
}
