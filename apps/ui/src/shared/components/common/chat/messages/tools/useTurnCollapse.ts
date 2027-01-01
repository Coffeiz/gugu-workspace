import { nextTick, shallowRef, watch, type Ref } from 'vue'
import { createFlipTransaction } from '@/interaction/layout/flipCoordinator'
import type { TurnWorkSummaryPlan } from './turnSummary'

type Collapse = { height: number; skip: number }

/** 仅在本会话刚结束的一轮收起可见过程。历史加载、切换会话不重播。 */
export function useTurnCollapse(
  viewport: Ref<HTMLElement | null>,
  session: () => string | number | null | undefined,
  active: () => boolean,
  plans: Ref<TurnWorkSummaryPlan[]>,
  expanded: Ref<Set<string>>,
  scroll: { isPinned: () => boolean; measureSummary: () => Promise<void> },
  beginReadingLayout?: () => void,
) {
  const transitions = shallowRef(new Map<string, Collapse>())
  watch([session, active, plans], ([id, busy, current], [previousId, wasBusy, previous], onCleanup) => {
    const el = viewport.value
    if (!el?.clientHeight || id !== previousId || busy || !wasBusy) return
    const last = current.at(-1)
    if (!last || previous.some(plan => plan.key === last.key)) return
    // 最终回复可能刚撑高列表，沿用测量前的用户意图。
    const reading = !scroll.isPinned()
    if (reading) beginReadingLayout?.()
    const bounds = el.getBoundingClientRect()
    const scaleY = el.offsetHeight > 0 && bounds.height > 0 ? bounds.height / el.offsetHeight : 1
    const sizes = new Map<string, Collapse>()
    // 从末尾找到旧视口里的过程行。虚拟列表可能已卸载本轮开头，不要重新挂载整轮。
    const rows = el.querySelectorAll<HTMLElement>('[data-turn-index]')
    const visible = []
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i]!
      const index = Number(row.dataset.turnIndex)
      if (index > last.finalIndex) continue
      const rect = row.getBoundingClientRect()
      if (rect.bottom <= bounds.top) break
      if (rect.top < bounds.bottom) visible.push({ index, rect, row })
    }
    const segments = current.filter(plan => plan.finalIndex === last.finalIndex)
    for (const plan of segments) {
      const segment = visible.filter(row => row.index >= plan.startIndex && row.index <= plan.endIndex)
      const first = segment.at(-1), end = segment[0]
      if (!first || !end) continue
      // 不把用户正在阅读的过程折叠掉。
      if (reading) expanded.value.add(plan.key)
      else if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
        sizes.set(plan.key, {
          // 摘要外层会保留末行的下内边距，不能在折叠区域里重复计算；缩放舞台下换算回局部 CSS 像素。
          height: (end.rect.bottom - Math.max(first.rect.top, bounds.top)) / scaleY - (parseFloat(getComputedStyle(end.row).paddingBottom) || 0),
          skip: first.index - plan.startIndex,
        })
    }
    // 过程行换成摘要内部的节点后，用原始行号找回同一段内容。
    const locate = (index: number) => el.querySelector<HTMLElement>(
      `[data-turn-source="${index}"], [data-turn-index="${index}"]`,
    )
    const currentTurn = () => viewport.value === el && session() === id && !active()
    if (reading) {
      const anchor = visible.at(-1)
      if (!anchor || !segments.some(plan => anchor.index >= plan.startIndex && anchor.index <= plan.endIndex)) return
      void nextTick(async () => {
        if (!currentTurn()) return
        await scroll.measureSummary()
        if (!currentTurn()) return
        const target = locate(anchor.index)
        if (target) el.scrollTop += (target.getBoundingClientRect().top - anchor.rect.top) / scaleY
      })
      return
    }
    if (!sizes.size) return
    const moving = visible.filter(({ index }) => index === last.finalIndex || segments.some(plan =>
      sizes.has(plan.key) && index >= plan.startIndex && index <= plan.endIndex,
    ))
    const duration = parseFloat(getComputedStyle(el).getPropertyValue('--motion-hover-card'))
    // 虚拟行包含水平内边距，摘要内的消息不包含。收纳只补偿纵向换位。
    const flip = createFlipTransaction({
      verticalOnly: true,
      duration: Number.isFinite(duration) ? duration : 250,
      easing: 'var(--motion-ease-emphasis)',
    })
    flip.capture(moving.map(({ index, row }) => ({ key: index, element: row })), moving.map(({ rect }) => rect))
    transitions.value = sizes
    onCleanup(() => {
      flip.cancel()
      if (transitions.value === sizes) transitions.value = new Map()
    })
    // FLIP 补偿换行容器造成的位置变化。后续高度过渡仍由各列表原有的贴底逻辑跟随。
    void nextTick(() => {
      if (transitions.value !== sizes) return
      transitions.value = new Map()
      void nextTick(async () => {
        if (!currentTurn()) return
        await scroll.measureSummary()
        if (!currentTurn()) return
        flip.measure(moving.flatMap(({ index }) => {
          const element = locate(index)
          return element ? [{ key: index, element }] : []
        }))
        void flip.play()
      })
    })
  })
  return transitions
}
