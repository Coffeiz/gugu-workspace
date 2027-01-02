import type { ModelChoice } from '../types'

export function modelChoices(models: readonly ModelChoice[]) {
  const groups = new Map<string, ModelChoice>()
  for (const m of models) {
    const id = m.family || m.id
    const previous = groups.get(id)
    if (!previous || !m.variant || (previous.variant && m.variant === 'medium')) groups.set(id, m)
  }
  return [...groups].map(([value, m]) => ({
    value,
    group: m.group,
    name: m.name,
    label: m.variant ? m.label.replace(/\s*\((minimal|low|medium|high|xhigh|max)\)$/i, '') : m.label,
    id: m.id,
  }))
}

export function groupModelOptions<T extends { value: string; label: string; group?: string }>(choices: readonly T[]) {
  const groups = new Map<string, T[]>()
  for (const option of choices) {
    const title = option.group ?? ''
    const items = groups.get(title) ?? []
    items.push(option)
    groups.set(title, items)
  }
  return Array.from(groups, ([title, options]) => ({ key: title, title, options }))
}
