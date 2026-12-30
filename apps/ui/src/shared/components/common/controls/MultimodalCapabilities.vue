<template>
  <div class="multimodal-capabilities" :class="`multimodal-capabilities--${variant}`">
    <div v-if="title" class="multimodal-capabilities-title">
      <span>{{ title }}</span>
      <span v-if="hint" class="multimodal-capabilities-hint">{{ hint }}</span>
    </div>
    <div v-for="dim in dims" :key="dim.key" class="multimodal-capability-row">
      <div class="multimodal-capability-label">
        <span>{{ dim.label }}</span>
        <span v-if="dim.hint && variant === 'admin'" class="multimodal-capabilities-hint">{{ dim.hint }}</span>
      </div>
      <ActionButton fit size="sm" variant="secondary" :disabled="probing !== null && probing !== dim.key" @click="$emit('probe', dim.key)">
        {{ probing === dim.key ? probingLabel : probeLabel }}
      </ActionButton>
      <ToggleSwitch :model-value="Boolean(model[dim.key])" :aria-label="$t('pageUi.switchDimension', { label: dim.label })" @update:model-value="model[dim.key] = $event" />
    </div>
  </div>
</template>

<script setup lang="ts">
import ActionButton from './ActionButton.vue'
import ToggleSwitch from '@/components/common/controls/ToggleSwitch.vue'

type Dimension = { key: string; label: string; hint?: string }
withDefaults(defineProps<{
  model: any
  dims: readonly Dimension[]
  title?: string
  hint?: string
  probing?: string | null
  probeLabel: string
  probingLabel: string
  variant?: 'compact' | 'admin'
}>(), { title: '', hint: '', probing: null, variant: 'compact' })
defineEmits<{ (event: 'probe', key: string): void }>()
</script>

<style scoped>
.multimodal-capabilities { display: flex; flex-direction: column; gap: var(--space-xs); }
.multimodal-capabilities-title { display: flex; flex-direction: column; gap: var(--space-xs); color: var(--text-primary, inherit); font-size: var(--font-size-sm); font-weight: var(--font-weight-medium); }
.multimodal-capabilities-hint { color: var(--text-secondary, #888); font-size: var(--font-size-xs); font-weight: var(--font-weight-regular); }
.multimodal-capability-row { display: flex; align-items: center; gap: var(--space-sm); min-height: var(--control-height-md); color: var(--text-primary, inherit); font-size: var(--font-size-sm); }
.multimodal-capability-label { display: flex; flex-direction: column; gap: var(--space-xs); min-width: 34px; flex: 1; }
.multimodal-capability-row > button { flex: 0 0 auto; }
.multimodal-capabilities--admin .multimodal-capability-row { min-height: 36px; }
.multimodal-capabilities--admin .pca-btn { display: inline-flex; align-items: center; justify-content: center; min-height: var(--control-md, 30px); padding: 6px 10px; border: 1px solid rgba(255,255,255,.1); border-radius: 8px; background: rgba(255,255,255,.06); color: rgba(255,255,255,.58); font-size: var(--font-size-sm); cursor: pointer; }
.multimodal-capabilities--admin .pca-btn:disabled { opacity: .5; cursor: default; }
</style>
