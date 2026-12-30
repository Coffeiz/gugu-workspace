<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import GuguChatActivityLine from './GuguChatActivityLine.vue'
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

let startHeight = props.initialHeight
function beginCollapse(element: Element) {
  prepareLeave(element)
  const node = element as HTMLElement
  if (startHeight && node.parentElement) {
    const header = node.getBoundingClientRect().top - node.parentElement.getBoundingClientRect().top
    node.style.height = Math.max(0, startHeight - header) + 'px'
    startHeight = undefined
  }
}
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

@media (prefers-reduced-motion: reduce) {
  .turn-work-summary :deep(.flip-chevron) { transition: none; }
}
</style>
