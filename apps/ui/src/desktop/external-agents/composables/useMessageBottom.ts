import { ref, watch, type Ref } from 'vue'

import { createBottomFollow } from '@/components/common/gugu-chat/messages/bottomFollow'
import { SCROLL_TO_BOTTOM_THRESHOLD } from '@/components/common/gugu-chat/messages/GuguChatScrollToBottom.vue'

export function useMessageBottom(
  viewport: Ref<HTMLElement | null>,
  content: Ref<HTMLElement | null>,
  sessionId: () => string | undefined,
) {
  const showScrollToBottom = ref(false)
  const bottom = createBottomFollow()
  function prepareCollapse() {
    if (viewport.value) bottom.prepareCollapse(viewport.value)
  }
  let jump: (() => void) | undefined
  watch([viewport, content, sessionId], ([el, body], _, cleanup) => {
    showScrollToBottom.value = false
    if (!el || !body) return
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
    jump = pin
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
  return { showScrollToBottom, prepareCollapse, scrollToBottom: () => jump?.() }
}
