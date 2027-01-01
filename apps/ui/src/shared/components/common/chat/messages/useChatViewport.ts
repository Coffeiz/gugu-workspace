import { ref, watch, type InjectionKey, type Ref } from 'vue'
import { createBottomFollow } from './bottomFollow'

export const chatViewportKey: InjectionKey<ReturnType<typeof useChatViewport>> = Symbol('chatViewport')

// 咕咕会话和消息列表共享同一份意图，独立挂载的外部会话按列表创建。
export function useChatViewport(
  element: Readonly<Ref<HTMLElement | null>>,
  settling: () => boolean,
  cancel: () => void,
  onScroll?: () => void,
) {
  const bottom = createBottomFollow()
  const distance = ref(0)
  let revision = 0
  let userMoved = false
  function invalidate() { return ++revision }
  function reset() {
    invalidate()
    userMoved = false
  }
  function interrupt() {
    if (settling()) userMoved = true
    invalidate()
    bottom.release()
    cancel()
  }
  function measure(el: HTMLElement, layout: boolean) {
    const following = bottom.isPinned()
    distance.value = layout ? bottom.reconcile(el) : bottom.record(el)
    if (following && !bottom.isPinned()) interrupt()
  }

  watch(settling, active => {
    if (!active) {
      userMoved = false
      if (bottom.isRestoring()) bottom.release()
    }
  }, { flush: 'sync' })

  watch(element, (el, _, cleanup) => {
    if (!el) return
    if (!settling()) bottom.pin(el)
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || el.inert) return
      // 在浏览器派发 scroll 前交出控制权。快照可读后，下翻也要取消迟到的定位。
      if (settling()) {
        const canMove = event.deltaY < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight
        if (canMove) interrupt()
      } else if (event.deltaY < 0 && bottom.isPinned() && el.scrollTop > 0) interrupt()
    }
    const scroll = () => {
      measure(el, false)
      if (!settling()) onScroll?.()
    }
    el.addEventListener('scroll', scroll, { passive: true })
    el.addEventListener('wheel', wheel, { passive: true })
    cleanup(() => {
      el.removeEventListener('scroll', scroll)
      el.removeEventListener('wheel', wheel)
      invalidate()
    })
  }, { immediate: true })
  function reconcile() {
    const el = element.value
    if (el) measure(el, true)
  }
  return { bottom, distance, reconcile, invalidate, reset, get revision() { return revision }, get userMoved() { return userMoved } }
}
