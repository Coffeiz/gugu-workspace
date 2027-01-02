<template>
  <component :is="button ? 'button' : 'div'" class="activity-line"
    :class="{ 'activity-summary': button }" :type="button ? 'button' : undefined">
    <span class="activity-symbol" :class="{ 'is-running': indicator === 'running' }" aria-hidden="true">
      <slot name="symbol">
        <span v-if="indicator === 'dots'" class="activity-dots"><i v-for="dot in 3" :key="dot" /></span>
        <svg v-else-if="indicator === 'arrow'" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3v6h8M9 6l3 3-3 3" /></svg>
      </slot>
    </span>
    <span class="activity-text" role="status" :aria-live="typing ? 'off' : undefined">
      <span v-if="typewritten" :key="motionKey" class="activity-label">
        <span v-for="(character, index) in characters" :key="index + ':' + character" v-fade-glyph>{{ character }}</span>
      </span>
      <span v-else-if="revealLeftToRight" :key="sweepKey" class="activity-label">
        <span v-for="(character, index) in characters" :key="index + ':' + character" v-fade-glyph="index">{{ character }}</span>
      </span>
      <Transition v-else :css="false" :appear="indicator !== 'arrow' || motionKey !== undefined" @enter="el => fadeLabel(el)">
        <span :key="motionKey ?? label" class="activity-label">{{ label }}</span>
      </Transition>
      <slot name="status" />
    </span>
    <slot />
  </component>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { animateStreamFade } from '@/components/common/content/markdownStreamMotion'

const props = withDefaults(defineProps<{
  button?: boolean
  typing?: boolean
  typewritten?: boolean
  reveal?: boolean
  motionKey?: string
  label: string
  indicator?: 'dots' | 'running' | 'arrow'
}>(), {
  reveal: undefined,
  indicator: 'arrow',
})

const sweepStepMs = 35
const characters = computed(() => Array.from(props.label))
const revealLeftToRight = computed(() => props.reveal ?? props.indicator !== 'arrow')
const sweepKey = computed(() => props.indicator === 'dots' ? props.label : (props.motionKey ?? props.label))
const vFadeGlyph = {
  mounted(element: HTMLElement, { value }: { value?: number }) {
    if ((value === undefined && !props.typing) || !element.textContent?.trim() || prefersReducedMotion()) return
    // 单层模糊收敛到清晰，避免 text-shadow 在字形变锐后留下重影。
    element.animate?.([
      { color: 'var(--theme-content-primary)', opacity: 0, filter: 'blur(1px)', transform: 'translateY(4px)', easing: 'ease-out' },
      { color: 'var(--theme-content-primary)', opacity: 1, filter: 'blur(0.4px)', transform: 'translateY(-0.5px)', offset: 0.45 },
      { opacity: 1, filter: 'blur(0)', transform: 'none', offset: 0.75 },
      { opacity: 1, filter: 'none', transform: 'none' },
    ], { delay: (value ?? 0) * sweepStepMs, duration: 10 * sweepStepMs, easing: 'linear', fill: 'backwards' })
  },
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

function fadeLabel(element: Element) {
  if (!prefersReducedMotion()) animateStreamFade(element, 0, 'label')
}
</script>

<style scoped>
.activity-line {
  display: flex; align-items: center; gap: var(--space-xs);
  box-sizing: border-box; width: 100%; min-block-size: var(--gugu-chat-tool-capsule-min-height);
  padding: var(--space-xs) 10px; border: 0;
  background: transparent; color: var(--content-secondary); font: inherit; font-size: var(--font-size-sm);
  line-height: var(--line-height-ui); text-align: start;
}
.activity-summary {
  inline-size: fit-content; max-inline-size: 100%;
  cursor: pointer; border-radius: var(--radius-sm);
  transition: background-color var(--motion-hover-control) var(--motion-ease-standard);
}
.activity-summary:hover { background-color: var(--surface-soft-hover); }
.activity-summary:hover .activity-label,
.activity-summary:focus-visible .activity-label { color: var(--content-primary); }
.activity-summary:focus-visible { outline: 2px solid var(--border-focus); }
.activity-symbol { display: grid; place-items: center; flex: 0 0 16px; width: 16px; height: 16px; line-height: 16px; font-family: var(--font-sans); }
.activity-line :deep(svg) { flex-shrink: 0; aspect-ratio: 1; }
.activity-symbol.is-running { color: var(--action-primary); }
.activity-symbol.is-running::before {
  content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor;
  animation: activity-pulse 1100ms var(--motion-ease-standard) infinite;
}
.activity-text { min-width: 0; overflow-wrap: anywhere; }
.activity-summary .activity-text { display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--space-xs); }
.activity-summary .activity-label {
  min-width: 0;
  color: var(--content-secondary);
  transition: color var(--motion-hover-control) var(--motion-ease-standard);
}
.activity-label { display: inline-block; }
.activity-label > span { display: inline-block; white-space: pre; }
.activity-dots { display: inline-flex; align-items: center; gap: 2px; }
.activity-dots i {
  width: 3px; height: 3px; border-radius: 50%; background: currentColor;
  animation: activity-pulse 1000ms var(--motion-ease-standard) infinite;
}
.activity-dots i:nth-child(2) { animation-delay: 120ms; }
.activity-dots i:nth-child(3) { animation-delay: 240ms; }
.activity-summary :slotted(.flip-chevron) { flex: none; }
@keyframes activity-pulse { 0%, 100% { opacity: 0.4; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .activity-symbol.is-running::before, .activity-dots i { animation: none; }
  .activity-summary { transition: none; }
}
</style>
