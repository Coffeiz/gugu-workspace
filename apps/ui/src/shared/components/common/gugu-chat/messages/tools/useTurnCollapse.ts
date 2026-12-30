import { nextTick, shallowRef, watch, type Ref } from 'vue'
import type { TurnWorkSummaryPlan } from './turnSummary'

type Collapse = { height: number; skip: number }

/** 仅在本会话刚结束的一轮收起可见过程。历史加载、切换会话不重播。 */
export function useTurnCollapse(
  viewport: Ref<HTMLElement | null>,
  session: () => string | number | null | undefined,
  active: () => boolean,
  plans: Ref<TurnWorkSummaryPlan[]>,
  expanded: Ref<Set<string>>,
) {
  const transitions = shallowRef(new Map<string, Collapse>())
  watch([session, active, plans], ([id, busy, current], [previousId, wasBusy, previous]) => {
    const el = viewport.value
    if (!el?.clientHeight || id !== previousId || busy || !wasBusy) return
    const last = current.at(-1)
    if (!last || previous.some(plan => plan.key === last.key)) return
    const reading = el.scrollHeight - el.scrollTop - el.clientHeight > 2
    const bounds = el.getBoundingClientRect()
    const sizes = new Map<string, Collapse>()
    // 从末尾找到旧视口里的过程行。虚拟列表可能已卸载本轮开头，不要重新挂载整轮。
    const rows = el.querySelectorAll<HTMLElement>('[data-turn-index]')
    const visible = []
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i]!
      const index = Number(row.dataset.turnIndex)
      if (index >= last.finalIndex) continue
      const rect = row.getBoundingClientRect()
      if (rect.bottom <= bounds.top) break
      if (rect.top < bounds.bottom) visible.push({ index, rect })
    }
    for (const plan of current) {
      if (plan.finalIndex !== last.finalIndex) continue
      const segment = visible.filter(row => row.index >= plan.startIndex && row.index <= plan.endIndex)
      const first = segment.at(-1), end = segment[0]
      if (!first || !end) continue
      // 不把用户正在阅读的过程折叠掉。
      if (reading) expanded.value.add(plan.key)
      else if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
        sizes.set(plan.key, {
          height: end.rect.bottom - Math.max(first.rect.top, bounds.top),
          skip: first.index - plan.startIndex,
        })
    }
    if (!sizes.size) return
    transitions.value = sizes
    // 初次渲染保留原高度，下一次更新复用手动收起时的离场过渡。
    void nextTick(() => { if (transitions.value === sizes) transitions.value = new Map() })
  })
  return transitions
}
