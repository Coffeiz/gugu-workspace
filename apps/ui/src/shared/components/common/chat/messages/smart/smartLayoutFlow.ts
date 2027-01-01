// 只计算偏移，不移动节点。等高时从左开始，跨列卡片之后重新对齐。
export function packSmartCards(cards: readonly { height: number; full: boolean }[], gap: number) {
  let left = 0, right = 0
  return cards.map(({ height, full }) => {
    const first = left <= right
    const top = full ? Math.max(left, right) : Math.min(left, right)
    const end = top + height + gap
    if (full || first) left = end
    if (full || !first) right = end
    return { top, column: full ? '1 / -1' : first ? '1' : '2' }
  })
}

export function observeSmartLayout(root: HTMLElement) {
  const grids = Array.from(root.querySelectorAll<HTMLElement>('.chat-smart-layout-view .chat-smart-layout[data-columns="2"]'))
  if (!grids.length || typeof ResizeObserver === 'undefined') return () => {}
  const groups = grids.map(grid => ({ grid, cards: Array.from(grid.children) as HTMLElement[] }))
  function layout() {
    for (const { grid } of groups) {
      const style = getComputedStyle(grid)
      const width = grid.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      grid.classList.toggle('is-packed', width >= 720 && !grid.parentElement?.closest('.is-packed'))
    }
    // 先按新列宽测量，异步对象加载、折叠和条件显隐均由同一观察器重新计算。
    for (const { grid, cards } of groups) {
      if (!grid.classList.contains('is-packed')) continue
      const visible = cards.filter(card => card.getClientRects().length)
      const positions = packSmartCards(visible.map(card => ({
        height: card.getBoundingClientRect().height, full: card.dataset.uiSpan === '2',
      })), parseFloat(getComputedStyle(grid).rowGap) || 0)
      positions.forEach(({ top, column }, index) => {
        const style = visible[index]!.style
        style.setProperty('--flow-column', column)
        style.setProperty('--flow-start', top + 'px')
      })
    }
  }
  let frame = 0
  const observer = new ResizeObserver(() => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; layout() })
  })
  for (const { grid, cards } of groups) {
    observer.observe(grid)
    for (const card of cards) observer.observe(card, { box: 'border-box' })
  }
  layout()
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  }
}
