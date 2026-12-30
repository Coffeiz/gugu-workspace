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

// 模型只能选择内置图标。别名在生成 HTML 前归一，绝不直接插入用户输入。
const aliases = new Map([['success','check'], ['error','warning']])
export const iconExamples = 'check, warning, info, clock, calendar-blank, map-pin, trend-up, user'

export function resolveSmartIcon(value: unknown) {
  if (typeof value !== 'string') return
  const name = aliases.get(value) ?? value
  if (smartViewIcons.has(name) || name === 'map-pin' || name === 'trend-up') return name
}
