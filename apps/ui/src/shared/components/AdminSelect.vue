<template>
  <SelectPopup
    :model-value="modelValue"
    :options="options"
    :placeholder="placeholder"
    :disabled="disabled"
    :aria-label="ariaLabel"
    :style="{ minWidth: 'min(100%, ' + triggerMinW + 'px)' }"
    trigger-class="asel-trigger"
    popup-class="asel-popup popup-menu-dark asel-popup--model-list"
    @update:model-value="emit('update:modelValue', $event)"
  />
</template>

<script setup lang="ts">
import { computed, type PropType } from 'vue'
import SelectPopup from '@/components/common/controls/SelectPopup.vue'

const props = defineProps({
  modelValue: { type: String, default: '' },
  options:    { type: Array as PropType<{ value: any; label: string }[]>, default: () => [] },
  placeholder:{ type: String, default: '请选择' },
  disabled:   { type: Boolean, default: false },
  ariaLabel:  { type: String, default: '' },
})
const emit = defineEmits<{ 'update:modelValue': [value: any] }>()

// Auto min-width to fit the longest option label
// Chinese chars ≈ 15px, ASCII chars ≈ 8px; plus trigger padding (12px * 2) + chevron (11+8=19px)
const triggerMinW = computed(() => {
  if (!props.options.length) return 110
  const max = Math.max(...props.options.map(o => {
    let w = 0
    for (const ch of o.label) w += ch.charCodeAt(0) > 0x7f ? 15 : 8
    return w + 24 + 19  // padding + chevron
  }))
  return Math.max(110, max)
})
</script>
