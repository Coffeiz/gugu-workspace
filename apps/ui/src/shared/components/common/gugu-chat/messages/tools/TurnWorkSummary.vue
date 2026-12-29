<script setup lang="ts">
import { computed, onScopeDispose } from 'vue'
import { useI18n } from 'vue-i18n'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import GuguChatActivityLine from './GuguChatActivityLine.vue'
import { formatToolDuration } from './toolActivity'

const props = defineProps<{
  elapsedMs?: number
  expanded: boolean
  label?: string
  collapsibleContent?: boolean
}>()

defineEmits<{ toggle: [] }>()

const { t } = useI18n()
const chevronTransition = 'transform var(--motion-hover-card) var(--motion-ease-emphasis)'
const summaryLabel = computed(() => {
  if (props.label) return props.label
  const duration = formatToolDuration(props.elapsedMs)
  return duration ? t('chatUi.turnWorkedFor', { duration }) : t('chatUi.turnWorkProcess')
})

const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')
const revealTransition = 'height var(--motion-hover-card) var(--motion-ease-emphasis), opacity var(--motion-hover-card) var(--motion-ease-standard)'
const cleanups = new Map<HTMLElement, () => void>()

function prepareEnter(element: Element) {
  const node = element as HTMLElement
  node.style.height = '0px'
  node.style.opacity = '0'
  node.style.overflow = 'hidden'
}

function prepareLeave(element: Element) {
  const node = element as HTMLElement
  node.style.height = `${node.getBoundingClientRect().height}px`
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
  node.style.height = ''
  node.style.opacity = ''
  node.style.overflow = ''
  node.style.transition = ''
}

function cancel(element: Element) {
  cleanups.get(element as HTMLElement)?.()
  cleanup(element)
}

onScopeDispose(() => {
  for (const cancelFn of cleanups.values()) cancelFn()
})
</script>

<template>
  <section class="turn-work-summary">
    <GuguChatActivityLine
      button
      :aria-expanded="expanded"
      :label="summaryLabel"
      indicator="arrow"
      :reveal="false"
      @click="$emit('toggle')"
    >
      <FlipChevron :open="expanded" :size="10" :transition="chevronTransition" aria-hidden="true" />
    </GuguChatActivityLine>
    <Transition
      v-if="collapsibleContent"
      :css="false"
      @before-enter="prepareEnter"
      @enter="animateEnter"
      @after-enter="cleanup"
      @enter-cancelled="cancel"
      @before-leave="prepareLeave"
      @leave="animateLeave"
      @after-leave="cleanup"
      @leave-cancelled="cancel"
    >
      <div v-if="expanded" class="turn-work-reveal">
        <div class="turn-work-body">
          <slot />
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.turn-work-summary {
  inline-size: 100%;
  min-width: 0;
}

.turn-work-summary :deep(.activity-label) {
  font-variant-numeric: tabular-nums;
}

.turn-work-summary :deep(.flip-chevron) {
  transform-origin: center;
  transition: transform var(--motion-hover-card, 250ms) var(--motion-ease-emphasis, cubic-bezier(0.16, 1, 0.3, 1));
}

.turn-work-reveal {
  min-block-size: 0;
  overflow: hidden;
}

.turn-work-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  padding-top: var(--space-xs);
  color: var(--content-primary);
}

@media (prefers-reduced-motion: reduce) {
  .turn-work-summary :deep(.flip-chevron) { transition: none; }
}
</style>
