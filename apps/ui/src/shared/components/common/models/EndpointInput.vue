<template>
  <div ref="root" class="endpoint-input">
    <SelectPopup
      v-if="locked"
      class="endpoint-select-popup"
      :model-value="selectedPreset?.id || ''"
      :options="selectOptions"
      :placeholder="placeholder"
      :aria-label="ariaLabel"
      :disabled="disabled"
      auto-flip
      horizontal-align="start"
      trigger-class="endpoint-trigger"
      popup-class="endpoint-options-host"
    >
      <template #trigger="{ open: menuOpen }">
        <span class="endpoint-trigger-text">
          <span v-if="selectedPreset" class="endpoint-trigger-label">{{ selectedPreset.label }}</span>
          <span class="endpoint-trigger-url">{{ modelValue || placeholder }}</span>
        </span>
        <FlipChevron :open="menuOpen" :size="11" class="endpoint-trigger-chevron" />
      </template>
      <template #options="{ close }">
        <div :id="listId" class="endpoint-options" role="listbox" :aria-label="ariaLabel">
          <button
            v-for="preset in presets"
            :key="preset.id"
            type="button"
            class="endpoint-option popup-menu-item"
            :class="{ active: isPresetActive(preset) }"
            role="option"
            :aria-selected="isPresetActive(preset)"
            @mousedown.prevent="choosePreset(preset, close)"
          >
            <span class="endpoint-option-label">{{ preset.label }}</span>
            <span class="endpoint-option-url">{{ preset.url }}</span>
          </button>
        </div>
      </template>
    </SelectPopup>
    <template v-else>
      <div ref="anchor" class="endpoint-input-row">
        <input
          :value="modelValue"
          class="form-input endpoint-text-input"
          :placeholder="placeholder"
          :aria-label="ariaLabel"
          :disabled="disabled"
          :aria-controls="open && presets.length ? listId : undefined"
          @input="$emit('update:modelValue', ($event.target as HTMLInputElement).value)"
          @keydown.esc.stop="open = false"
        />
        <button
          v-if="presets.length"
          type="button"
          class="endpoint-preset-btn"
          :disabled="disabled"
          :aria-expanded="open"
          :aria-controls="open ? listId : undefined"
          @mousedown.prevent
          @click="open = !open"
        >
          <span>{{ presetButtonLabel }}</span>
          <FlipChevron :open="open" :size="10" />
        </button>
      </div>
      <PopupMenu
        v-if="presets.length"
        :show="open"
        :anchor="anchor"
        placement="auto"
        match-anchor-width
        popup-class="endpoint-options-host"
      >
        <div :id="listId" class="endpoint-options" role="listbox" :aria-label="ariaLabel">
          <button
            v-for="preset in presets"
            :key="preset.id"
            type="button"
            class="endpoint-option popup-menu-item"
            :class="{ active: isPresetActive(preset) }"
            role="option"
            :aria-selected="isPresetActive(preset)"
            @mousedown.prevent="choosePreset(preset)"
          >
            <span class="endpoint-option-label">{{ preset.label }}</span>
            <span class="endpoint-option-url">{{ preset.url }}</span>
          </button>
        </div>
      </PopupMenu>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, type PropType } from 'vue'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import SelectPopup from '@/components/common/controls/SelectPopup.vue'
import PopupMenu from '@/components/common/overlays/PopupMenu.vue'
import type { EndpointPresetOption } from '@/utils/providerEndpoints'

export type { EndpointPresetOption }

const props = defineProps({
  modelValue: { type: String, default: '' },
  presets: { type: Array as PropType<readonly EndpointPresetOption[]>, default: () => [] },
  allowCustom: { type: Boolean, default: true },
  placeholder: { type: String, default: '' },
  ariaLabel: { type: String, default: '' },
  presetButtonLabel: { type: String, default: '预设' },
  selectedPresetId: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  selectPreset: [preset: EndpointPresetOption]
}>()

const listId = useId()
const root = ref<HTMLElement | null>(null)
const anchor = ref<HTMLElement | null>(null)
const open = ref(false)
const locked = computed(() => !props.allowCustom && props.presets.length > 0)
const selectOptions = computed(() => props.presets.map(item => ({ value: item.id, label: item.label })))
const selectedPreset = computed(() => {
  if (props.selectedPresetId) {
    const byId = props.presets.find(item => item.id === props.selectedPresetId)
    if (byId) return byId
  }
  return props.presets.find(item => item.url === props.modelValue) ?? null
})

function isPresetActive(preset: EndpointPresetOption) {
  return props.modelValue === preset.url && (!props.selectedPresetId || props.selectedPresetId === preset.id)
}

function choosePreset(preset: EndpointPresetOption, close?: () => void) {
  emit('update:modelValue', preset.url)
  emit('selectPreset', preset)
  open.value = false
  close?.()
}

function closeOutside(event: MouseEvent) {
  if (open.value && !root.value?.contains(event.target as Node)) open.value = false
}

onMounted(() => document.addEventListener('mousedown', closeOutside))
onBeforeUnmount(() => document.removeEventListener('mousedown', closeOutside))
</script>

<style scoped>
.endpoint-input { min-width: 0; width: 100%; }
.endpoint-select-popup { display: block; width: 100%; min-width: 0; }
.endpoint-input-row { display: flex; gap: var(--space-sm); min-width: 0; }
.endpoint-text-input { flex: 1; width: 100%; min-width: 0; box-sizing: border-box; }
.endpoint-trigger-text {
  display: flex;
  align-items: baseline;
  gap: var(--space-sm);
  min-width: 0;
  overflow: hidden;
}
.endpoint-trigger-label {
  flex: none;
  color: var(--text-primary);
  font-weight: var(--font-weight-medium);
  font-size: var(--font-size-sm);
}
.endpoint-trigger-url {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
}
.endpoint-trigger-chevron { flex-shrink: 0; color: var(--popup-item-fg-muted); }
.endpoint-preset-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  flex: 0 0 auto;
  padding: 6px 10px;
  border: 1px solid var(--control-border);
  border-radius: 8px;
  background: var(--control-bg);
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
}
.endpoint-preset-btn:disabled { opacity: .5; cursor: default; }
:global(.popup-menu-host.endpoint-options-host) { max-height: min(260px, calc(100dvh - 12px)); box-sizing: border-box; }
.endpoint-options { display: grid; gap: var(--option-gap); }
.endpoint-option {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
}
.endpoint-option-label { color: var(--text-primary); font-size: var(--font-size-sm); font-weight: var(--font-weight-medium); }
.endpoint-option-url { color: var(--text-secondary); font-size: var(--font-size-xs); }
</style>
