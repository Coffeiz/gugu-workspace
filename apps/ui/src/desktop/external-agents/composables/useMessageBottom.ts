import { watch, type Ref } from 'vue'

export function useMessageBottom(
  viewport: Ref<HTMLElement | null>,
  content: Ref<HTMLElement | null>,
  sessionId: () => string | undefined,
) {
  watch([viewport, content, sessionId], ([el, body], _, cleanup) => {
    if (!el || !body) return
    // 记录上一次贴底位置。布局变高时滚动距离会变大，只有主动向上翻才解除跟随。
    let bottom: number | null = 0
    const follow = () => {
      if (bottom === null) return
      if (el.scrollTop < bottom - 1 && el.scrollHeight - el.clientHeight - el.scrollTop > 1) {
        bottom = null
        return
      }
      el.scrollTop = el.scrollHeight
      bottom = el.scrollTop
    }
    const onScroll = () => {
      if (el.scrollHeight - el.clientHeight - el.scrollTop <= 1) bottom = el.scrollTop
      else if (bottom !== null && el.scrollTop < bottom - 1) bottom = null
    }
    follow()
    const observer = new ResizeObserver(follow)
    observer.observe(el)
    observer.observe(body)
    el.addEventListener('scroll', onScroll)
    cleanup(() => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
    })
  }, { flush: 'post' })
}
