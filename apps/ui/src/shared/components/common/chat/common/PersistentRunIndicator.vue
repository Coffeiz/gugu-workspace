<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePersistentTimer, type PersistentTiming } from '../composables/usePersistentTimer'

const gradient = useId()
// 两段镜像等长，先画 ↖，再画 ↗。各自的流光只在本段笔画内可见。
const segments = [
  { mask: useId(), path: 'M18 7a5 5 0 0 1 0 10c-4 0-8-10-12-10' },
  { mask: useId(), path: 'M6 7a5 5 0 0 0 0 10c4 0 8-10 12-10' },
]
const strokeWidth = 2.6
const props = defineProps<PersistentTiming & { paused?: boolean }>()
const { t } = useI18n()
const timer = usePersistentTimer(props)
const status = computed(() => {
  if (props.paused || timer.value.kind === 'expired') return t('chat.goalPausedShort')
  if (timer.value.kind === 'starting') return t('chat.persistentStarting')
  return ''
})
const label = computed(() => timer.value.kind === 'elapsed' ? t('chat.persistentElapsed')
  : timer.value.kind === 'starting' ? '' : t('chat.persistentRemaining'))
const hint = computed(() => [t('profileByokUi.persistentMode'), status.value, label.value, timer.value.time].filter(Boolean).join(' '))
</script>

<template>
  <span class="persistent-indicator" :title="hint" :class="{ paused: paused || timer.kind === 'expired' }">
    <svg width="23" height="22" viewBox="-2 -1 28 26" fill="none" aria-hidden="true">
      <defs>
        <linearGradient :id="gradient" gradientUnits="userSpaceOnUse" x1="1" y1="7" x2="23" y2="17">
          <stop stop-color="var(--iris-400)" />
          <stop offset=".48" stop-color="var(--iris-600)" />
          <stop offset="1" stop-color="var(--iris-500)" />
        </linearGradient>
        <mask v-for="segment in segments" :id="segment.mask" :key="segment.mask"
          maskUnits="userSpaceOnUse" x="-2" y="-1" width="28" height="26">
          <path :d="segment.path" fill="none" stroke="white" :stroke-width="strokeWidth" />
        </mask>
      </defs>
      <g v-for="(segment, index) in segments" :key="segment.mask" :mask="`url(#${segment.mask})`">
        <path :d="segment.path" :stroke="`url(#${gradient})`" stroke-width="5" stroke-linecap="square" />
        <g v-if="!paused && timer.kind !== 'expired'" class="orbit-light" :class="{ upper: index === 1 }" stroke-linecap="round">
          <path class="trail" :d="segment.path" pathLength="50" stroke-dasharray="32 68" stroke-width="4" />
          <path class="halo" :d="segment.path" pathLength="50" stroke-dasharray="18 82" stroke-width="2.8" />
          <path class="glint" :d="segment.path" pathLength="50" stroke-dasharray="7 93" stroke-width="1.8" />
        </g>
        <!-- 交叉处的接触阴影也只落在下层笔画上。 -->
        <path v-if="index === 0" d="M9 15.4375C11 13.5625 13 10.4375 15 8.5625"
          stroke="var(--iris-900)" stroke-width="4.7" opacity=".52" />
      </g>
    </svg>
    <span role="timer" :aria-label="hint">{{ timer.time }}</span>
  </span>
</template>

<style scoped>
.persistent-indicator {
  position: absolute;
  inset-inline-start: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: var(--space-sm);
  pointer-events: auto;
  box-sizing: border-box;
  block-size: var(--control-height-md);
  padding-inline: var(--space-md);
  border: 1px solid color-mix(in srgb, var(--iris-500) 22%, var(--gugu-chat-assistant-border));
  border-radius: var(--radius-pill);
  box-shadow: var(--elevation-card);
  background: color-mix(in srgb, var(--iris-400) 8%, var(--surface-raised));
  color: var(--chat-persistent-fg);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.orbit-light path {
  stroke: var(--iris-50);
  animation: trace-infinity 3.2s linear infinite;
  animation-delay: calc(var(--start, 0s) + var(--lead, 0s));
}
/* 两段相差半个周期，接缝处沿用同一道流光。 */
.orbit-light.upper { --start: -1.6s; }
.orbit-light .trail { stroke: var(--iris-400); filter: blur(2px); opacity: .7; }
.orbit-light .halo { --lead: -.38s; filter: blur(1.4px); opacity: .52; }
.orbit-light .glint { --lead: -.66s; filter: blur(.85px); opacity: .92; }
@keyframes trace-infinity { from { stroke-dashoffset: 0; } to { stroke-dashoffset: -100; } }
@media (prefers-reduced-motion: reduce) {
  .orbit-light path { display: none; animation: none; }
}
.paused { color: var(--content-secondary); }
.paused svg { opacity: .65; }
</style>
