// 布局先缩短再增高时，浏览器可能已把 scrollTop 截到中间高度的上限。
// 只有滚动范围没变、位置却离开底部，才能据此认定用户上翻。
export function createBottomFollow() {
  let pinnedLimit: number | null = null
  function release() { pinnedLimit = null }
  function pin(el: HTMLElement) {
    pinnedLimit = Math.max(0, el.scrollHeight - el.clientHeight)
  }
  // 手动收起前布局还未变化，此时按实际位置校准，避免沿用上次测量的贴底状态。
  function prepareCollapse(el: HTMLElement) {
    if (el.scrollHeight - el.clientHeight - el.scrollTop <= 1) pin(el)
    else release()
  }
  function record(el: HTMLElement) {
    if (!el.clientHeight) return
    const limit = Math.max(0, el.scrollHeight - el.clientHeight)
    if (limit - el.scrollTop <= 1) pinnedLimit = limit
    else if (pinnedLimit === limit) release()
  }
  function needsFollow(el: HTMLElement) {
    if (pinnedLimit === null || !el.clientHeight) return false
    record(el)
    return pinnedLimit !== null && el.scrollHeight - el.clientHeight - el.scrollTop > 1
  }
  return { pin, record, release, prepareCollapse, needsFollow, isPinned: () => pinnedLimit !== null }
}
