<script setup lang="ts">
import type { PropType } from 'vue'
import type { ExternalAgentDriverId } from '../types'

defineProps({
  driverId: {
    type: String as PropType<ExternalAgentDriverId | 'claude'>,
    required: true,
  },
  size: {
    type: Number,
    default: 14,
  },
})
</script>

<template>
  <!-- 咕咕内置智能体：直接复用 /brand/bird-solid.svg，随 currentColor 适配明暗主题 -->
  <span
    v-if="driverId === 'gugu'"
    class="ea-driver-icon ea-gugu-bird"
    :style="{ width: `${size}px`, height: `${size}px` }"
    aria-hidden="true"
  />

  <!-- Codex：简洁几何终端/六边形标识，随 currentColor 适配明暗主题 -->
  <svg
    v-else-if="driverId === 'codex'"
    class="ea-driver-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M12 2.5 20.5 7.25v9.5L12 21.5 3.5 16.75v-9.5L12 2.5Z" />
    <path d="m8.5 9.5 3 2.5-3 2.5" />
    <path d="M13 14.5h3" />
  </svg>

  <!-- Antigravity：平滑反重力拱形丝带轮廓，随 currentColor 适配明暗主题 -->
  <svg
    v-else-if="driverId === 'antigravity'"
    class="ea-driver-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M4.2 19.6c-.8-.3-1.1-1.2-.5-2.1 2.2-3.4 4.1-9.1 6-12.1 1.1-1.8 3.5-1.8 4.6 0 1.9 3 3.8 8.7 6 12.1.6.9.3 1.8-.5 2.1-1 .4-2-.1-2.8-1.1-1.5-2-3.2-3.6-5-3.6s-3.5 1.6-5 3.6c-.8 1-1.8 1.5-2.8 1.1Z"
      fill="currentColor"
    />
  </svg>

  <svg v-else-if="driverId === 'dsh'" class="ea-driver-icon" :width="size" :height="size"
    viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path fill-rule="evenodd" d="M2 10c3-4 8-4 12 0 1.8 1.7 3 1.8 4 .6-1.4-2-1.1-4.4.2-6.1.5 2 1.5 2.8 3.8 3.1-.3 2-1 3.3-2.5 4.2C18.5 16 15 19 10 19c-4 0-7.7-3-8-9zm4.5.5a1 1 0 1 0 0 2 1 1 0 1 0 0-2Z"/>
  </svg>
  <svg v-else-if="driverId === 'workbuddy'" class="ea-driver-icon" :width="size" :height="size"
    viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <g transform="rotate(-28 12 12)">
      <path fill-rule="evenodd" d="M2 10V4.4Q2 2.6 3.6 3.4L8 5.8Q12 5 16 5.8L20.4 3.4Q22 2.6 22 4.4V10C25 17 20.5 21.5 12 21.5S-1 17 2 10ZM8.5 9A4.7 4.7 0 0 0 8.5 18.4H15.5A4.7 4.7 0 0 0 15.5 9Z" />
      <path d="M9 12.6v2.2m6-2.2v2.2" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" />
    </g>
  </svg>
  <!-- Claude（预留）：放射星芒标识 -->
  <svg
    v-else
    class="ea-driver-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <path d="M12 3.5v17" />
    <path d="M4.6 7.75 19.4 16.25" />
    <path d="M19.4 7.75 4.6 16.25" />
  </svg>
</template>

<style scoped>
.ea-driver-icon {
  display: block;
  flex: none;
}

.ea-gugu-bird {
  background-color: currentColor;
  mask: url('/brand/bird-solid.svg') center / contain no-repeat;
  -webkit-mask: url('/brand/bird-solid.svg') center / contain no-repeat;
}
</style>
