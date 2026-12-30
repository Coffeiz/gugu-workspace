<template>
  <div class="config-field">
    <label class="field-label">{{ label }}</label>
    <input
      class="field-input"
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
.config-field { display: flex; flex-direction: column; gap: var(--space-sm); }

.field-label {
  font-size: var(--font-size-xs); font-weight: var(--font-weight-medium);
  color: var(--content-secondary);
  text-transform: uppercase; letter-spacing: 0.06em;
}

.field-input {
  padding: 9px var(--space-md);
  border-radius: 9px;
  font-size: var(--font-size-ui);
  font-family: var(--font-sans);
  outline: none;
  width: 100%;
}
</style>
