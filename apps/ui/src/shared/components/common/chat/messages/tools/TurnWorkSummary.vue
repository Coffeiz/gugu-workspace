<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import ChatActivityLine from './ChatActivityLine.vue'
import { formatToolDuration } from './toolActivity'
import { useCollapseReveal } from './useCollapseReveal'

const props = defineProps<{
  initialHeight?: number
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

const { prepareEnter, animateEnter, prepareLeave, animateLeave, cleanup, cancel } = useCollapseReveal()

// 仅首次自动收纳逐字显示标题，后续手动开合不重播。
const revealTitle = Boolean(props.initialHeight)
let startHeight = props.initialHeight
function beginCollapse(element: Element) {
  prepareLeave(element)
  const node = element as HTMLElement
  node.classList.add('is-closing')
  if (startHeight && node.parentElement) {
    node.classList.add('is-gathering')
    const parent = node.parentElement
    const scaleY = parent.offsetHeight > 0 ? parent.getBoundingClientRect().height / parent.offsetHeight : 1
    const header = (node.getBoundingClientRect().top - parent.getBoundingClientRect().top) / (scaleY || 1)
    node.style.height = Math.max(0, startHeight - header) + 'px'
    startHeight = undefined
  }
}
</script>

<template>
  <section class="turn-work-summary">
    <ChatActivityLine
      button
      :aria-expanded="expanded"
      :label="summaryLabel"
      indicator="arrow"
      :reveal="revealTitle"
      @click="$emit('toggle')"
    >
      <FlipChevron :open="expanded" :size="10" :transition="chevronTransition" aria-hidden="true" />
    </ChatActivityLine>
    <Transition
      v-if="collapsibleContent"
      :css="false"
      @before-enter="prepareEnter"
      @enter="animateEnter"
      @after-enter="cleanup"
      @enter-cancelled="cancel"
      @before-leave="beginCollapse"
      @leave="animateLeave"
      @after-leave="cleanup"
      @leave-cancelled="cancel"
    >
      <div v-if="expanded || initialHeight" class="turn-work-reveal">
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

@media (prefers-reduced-motion: no-preference) {
  .turn-work-reveal.is-closing {
    pointer-events: none;
  }
  .is-gathering > .turn-work-body {
    animation: gather-work var(--motion-hover-card) var(--motion-ease-emphasis) both;
  }
}

@keyframes gather-work {
  to { translate: 0 -40%; }
}

@media (prefers-reduced-motion: reduce) {
  .turn-work-summary :deep(.flip-chevron) { transition: none; }
}
</style>
