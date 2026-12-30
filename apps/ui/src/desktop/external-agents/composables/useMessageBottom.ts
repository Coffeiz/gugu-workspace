import { ref, watch, type Ref } from 'vue'

import { createBottomFollow } from '@/components/common/gugu-chat/messages/bottomFollow'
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
    const bottom = createBottomFollow()
    const updateButton = () => {
      showScrollToBottom.value = el.scrollHeight - el.clientHeight - el.scrollTop > SCROLL_TO_BOTTOM_THRESHOLD
    }
    const pin = () => {
      el.scrollTop = el.scrollHeight
      bottom.pin(el)
      updateButton()
    }
    const follow = () => {
      if (bottom.needsFollow(el)) pin()
      else updateButton()
    }
    const onScroll = () => {
      bottom.record(el)
      updateButton()
    }
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && !event.ctrlKey) bottom.release()
    }
    jump = (behavior) => {
      if (behavior === 'smooth' && el.scrollHeight - el.clientHeight - el.scrollTop > 1) {
        // 动画期间由浏览器滚动，避免 ResizeObserver 把中间帧强行推到底。
        bottom.release()
        el.scrollTo({ top: el.scrollHeight, behavior })
        return
      }
      pin()
    }
    pin()
    const observer = new ResizeObserver(follow)
    observer.observe(el)
    observer.observe(body)
    el.addEventListener('scroll', onScroll)
    el.addEventListener('wheel', onWheel, { passive: true })
    cleanup(() => {
      jump = undefined
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel)
    })
  }, { flush: 'post' })
  return { showScrollToBottom, scrollToBottom: (behavior: 'auto' | 'smooth' = 'auto') => jump?.(behavior) }
}
