// 会话只有一个滚动目标。跟随时保存最后一次贴底的范围，区分用户上翻和重排截短。
type Mode = 'following' | 'reading' | 'restoring'

export function createBottomFollow() {
  let mode: Mode = 'reading'
  let limit = -1
  function release() { mode = 'reading' }
  function restore() { mode = 'restoring' }
  function follow(end: number) {
    mode = 'following'
    limit = end
  }
  function pin(el: HTMLElement) { follow(Math.max(0, el.scrollHeight - el.clientHeight)) }
  function prepareCollapse(el: HTMLElement) {
    const end = Math.max(0, el.scrollHeight - el.clientHeight)
    if (end - el.scrollTop <= 1) follow(end)
    else release()
  }
  // 同一次测量既决定是否跟随，也提供回到底部按钮的距离。仅布局变化可以写入。
  function measure(el: HTMLElement, layout = false) {
    const height = el.clientHeight
    if (!height) return 0
    const end = Math.max(0, el.scrollHeight - height)
    const gap = end - el.scrollTop
    if (mode === 'restoring') return gap
    if (gap <= 1) {
      if (!layout || mode === 'following') follow(end)
    } else if (mode === 'following') {
      if (limit === end) release()
      else if (layout) {
        el.scrollTop = end
        follow(end)
        return 0
      }
    }
    return gap
  }
  return {
    pin, release, restore, prepareCollapse,
    record: (el: HTMLElement) => measure(el),
    reconcile: (el: HTMLElement) => measure(el, true),
    isPinned: () => mode === 'following', isRestoring: () => mode === 'restoring',
  }
}
