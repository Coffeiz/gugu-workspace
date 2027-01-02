import { onScopeDispose } from 'vue'

const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')
const revealTransition = 'height var(--motion-hover-card) var(--motion-ease-emphasis), opacity var(--motion-hover-card) var(--motion-ease-emphasis)'

/** 共享的折叠展开高度/透明度过渡（含 ResizeObserver 跟踪异步图片/卡片高度变化）。 */
export function useCollapseReveal() {
  const cleanups = new Map<HTMLElement, () => void>()

  function prepareEnter(element: Element) {
    const node = element as HTMLElement
    node.style.height = '0px'
    node.style.opacity = '0'
    node.style.overflow = 'hidden'
  }

  function prepareLeave(element: Element) {
    const node = element as HTMLElement
    // 祖先存在 transform: scale(...)（如官网演示舞台）时，getBoundingClientRect 返回缩放后像素，
    // 写入 inline height 会被再次缩放导致高度骤跳；offsetHeight 始终是局部 CSS 像素。
    node.style.height = `${node.offsetHeight || node.getBoundingClientRect().height}px`
    node.style.opacity = '1'
    node.style.overflow = 'hidden'
  }

  function animate(element: Element, targetHeight: string, targetOpacity: string, done: () => void, followBody = false) {
    if (reducedMotion && reducedMotion.matches) {
      done()
      return
    }
    const node = element as HTMLElement
    cleanups.get(node)?.()
    let finished = false
    let timer: number | undefined
    let frame: number | undefined
    let observer: ResizeObserver | undefined
    const dispose = () => {
      if (finished) return
      finished = true
      observer?.disconnect()
      observer = undefined
      node.removeEventListener('transitionend', onEnd)
      delete node.dataset.collapseAnimating
      if (timer !== undefined) window.clearTimeout(timer)
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      cleanups.delete(node)
    }
    const finish = () => {
      if (finished) return
      dispose()
      done()
    }
    const onEnd = (event: TransitionEvent) => {
      if (event.target === node && event.propertyName === 'height') finish()
    }
    node.addEventListener('transitionend', onEnd)
    node.dataset.collapseAnimating = '1'
    if (followBody && typeof ResizeObserver !== 'undefined') {
      const body = node.firstElementChild as HTMLElement | null
      if (body) {
        observer = new ResizeObserver(() => {
          if (!finished) node.style.height = `${body.scrollHeight}px`
        })
        observer.observe(body)
      }
    }
    void node.offsetHeight
    node.style.transition = revealTransition
    frame = window.requestAnimationFrame(() => {
      frame = undefined
      if (finished) return
      node.style.height = targetHeight
      node.style.opacity = targetOpacity
    })
    timer = window.setTimeout(finish, 380)
    cleanups.set(node, dispose)
  }

  function animateEnter(element: Element, done: () => void) {
    animate(element, `${(element as HTMLElement).scrollHeight}px`, '1', done, true)
  }

  function animateLeave(element: Element, done: () => void) {
    animate(element, '0px', '0', done)
  }

  function cleanup(element: Element) {
    const node = element as HTMLElement
    delete node.dataset.collapseAnimating
    node.style.height = ''
    node.style.opacity = ''
    node.style.overflow = ''
    node.style.transition = ''
    node.dispatchEvent(new CustomEvent('gugu-collapse-settled', { bubbles: true }))
  }

  function cancel(element: Element) {
    cleanups.get(element as HTMLElement)?.()
    cleanup(element)
  }

  onScopeDispose(() => {
    for (const cancelFn of cleanups.values()) cancelFn()
  })

  return { prepareEnter, animateEnter, prepareLeave, animateLeave, cleanup, cancel }
}
