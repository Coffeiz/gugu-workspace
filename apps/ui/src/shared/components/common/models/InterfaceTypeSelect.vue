<template>
  <div v-if="options.length > 1" class="interface-type-select">
    <label>{{ label }}</label>
    <SegmentedTabs stretch :tabs="options" :model-value="modelValue" :aria-label="label"
      @update:model-value="$emit('update:modelValue', $event)" />
    <div v-if="hint" class="interface-type-hint">{{ hint }}</div>
  </div>
</template>

<script setup lang="ts">
import SegmentedTabs from '@/components/common/controls/SegmentedTabs.vue'

defineProps<{
  label: string
  modelValue: string
  options: Array<{ key: string; label: string }>
  hint?: string
}>()

defineEmits<{ 'update:modelValue': [value: string] }>()
</script>

<style scoped>
.interface-type-select { display:flex; flex-direction:column; gap:var(--space-sm); margin-bottom:10px; }
.interface-type-select > label { color:var(--content-secondary); font-size:var(--font-size-xs); font-weight:var(--font-weight-medium); }
.interface-type-hint { color:var(--content-secondary); font-size:var(--font-size-xs); line-height:1.5; }
</style>
