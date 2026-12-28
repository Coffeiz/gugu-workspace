<template>
  <span v-if="running" class="running-wave-text" :aria-label="text">
    <span
      v-for="(character, index) in characters"
      :key="index"
      class="running-wave-character"
      :style="{ animationDelay: `${index * waveStep}ms` }"
      aria-hidden="true"
    >{{ character }}</span>
  </span>
  <template v-else>{{ text }}</template>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  text: string
  running?: boolean
}>()

const characters = computed(() => Array.from(props.text))
// 波峰持续周期的 40%，留出剩余 60% 让整行依次起跳。
const waveStep = computed(() => Math.min(60, 720 / Math.max(1, characters.value.length - 1)))
</script>

<style scoped>
.running-wave-text {
  display: inline-block;
  padding-block: 2px;
  margin-block: -2px;
}

.running-wave-character {
  display: inline-block;
  white-space: pre;
  animation: running-wave 1.2s ease-in-out infinite;
}

@keyframes running-wave {
  0%, 40%, 100% { transform: translateY(0); }
  20% { transform: translateY(-1.5px); }
}

@media (prefers-reduced-motion: reduce) {
  .running-wave-character { animation: none; }
}
</style>
