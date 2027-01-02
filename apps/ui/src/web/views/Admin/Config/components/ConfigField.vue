<template>
  <div class="config-field">
    <label class="form-field-title">{{ label }}</label>
    <input
      class="form-input"
      :type="type"
      :value="modelValue"
      :placeholder="placeholder"
      @input="$emit('update:modelValue', type === 'number' ? +($event.target as HTMLInputElement).value : ($event.target as HTMLInputElement).value)"
    />
  </div>
</template>

<script setup lang="ts">
defineProps({
  label:       String,
  modelValue:  [String, Number],
  placeholder: String,
  type:        { type: String, default: 'text' },
})
defineEmits(['update:modelValue'])
</script>

<style scoped>
.config-field { display: flex; flex-direction: column; gap: var(--space-xs); }


</style>
