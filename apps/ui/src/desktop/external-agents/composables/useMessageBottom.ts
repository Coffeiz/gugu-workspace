import { ref, watch, type Ref } from 'vue'

import { SCROLL_TO_BOTTOM_THRESHOLD } from '@/components/common/gugu-chat/messages/GuguChatScrollToBottom.vue'

export function useMessageBottom(
  viewport: Ref<HTMLElement | null>,
  content: Ref<HTMLElement | null>,
  sessionId: () => string | undefined,
) {
  const showScrollToBottom = ref(false)
  let jump: ((behavior: 'auto' | 'smooth') => void) | undefined
  watch([viewport, content, sessionId], ([el, body], _, cleanup) => {
    showScrollToBottom.value = false
    if (!el || !body) return
    // 记录上一次贴底位置。布局变高时滚动距离会变大，只有主动向上翻才解除跟随。
    let bottom: number | null = 0
    const updateButton = () => {
      showScrollToBottom.value = el.scrollHeight - el.clientHeight - el.scrollTop > SCROLL_TO_BOTTOM_THRESHOLD
    }
    const follow = () => {
      updateButton()
      if (bottom === null) return
      if (el.scrollTop < bottom - 1 && el.scrollHeight - el.clientHeight - el.scrollTop > 1) {
        bottom = null
        return
      }
      el.scrollTop = el.scrollHeight
      bottom = el.scrollTop
      updateButton()
    }
    const onScroll = () => {
      updateButton()
      if (el.scrollHeight - el.clientHeight - el.scrollTop <= 1) bottom = el.scrollTop
      else if (bottom !== null && el.scrollTop < bottom - 1) bottom = null
    }
    jump = (behavior) => {
      if (behavior === 'smooth' && el.scrollHeight - el.clientHeight - el.scrollTop > 1) {
        // 动画期间由浏览器滚动，避免 ResizeObserver 把中间帧强行推到底。
        bottom = null
        el.scrollTo({ top: el.scrollHeight, behavior })
        return
      }
      el.scrollTop = el.scrollHeight
      bottom = el.scrollTop
      updateButton()
    }
    follow()
    const observer = new ResizeObserver(follow)
    observer.observe(el)
    observer.observe(body)
    el.addEventListener('scroll', onScroll)
    cleanup(() => {
      jump = undefined
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
    })
  }, { flush: 'post' })
  return { showScrollToBottom, scrollToBottom: (behavior: 'auto' | 'smooth' = 'auto') => jump?.(behavior) }
}
