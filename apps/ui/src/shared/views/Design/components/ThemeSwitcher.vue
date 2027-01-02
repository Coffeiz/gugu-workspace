<template>
  <div class="theme-controls" :aria-label="t('layout.switchTheme')">
    <div class="control-cluster">
      <span class="control-label">{{ t('preferences.palette') }}</span>
      <ThemePalettePicker :model-value="palette" @update:model-value="$emit('update:palette', $event)" />
    </div>
    <div v-if="!fixedSystemTheme" class="control-cluster">
      <span class="control-label">{{ t('onboardingUi.style.mode') }}</span>
      <SegmentedTabs :tabs="tabs" size="compact" :aria-label="t('onboardingUi.style.mode')" :model-value="modelValue"
        @update:model-value="selectTheme" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SegmentedTabs from '@/components/common/controls/SegmentedTabs.vue'
import type { ThemePalette, ThemePreference } from '@/composables/core/useTheme'
import { useI18n } from 'vue-i18n'
import ThemePalettePicker from '@/components/common/controls/ThemePalettePicker.vue'

defineProps<{ modelValue: ThemePreference; palette: ThemePalette; fixedSystemTheme?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: ThemePreference]; 'update:palette': [value: ThemePalette] }>()
const { t } = useI18n()
const themes: ThemePreference[] = ['light', 'dark', 'system']
const tabs = computed(() => themes.map(key => ({
  key, label: t(key === 'system' ? 'layout.followSystemOption' : `layout.${key}`),
})))
function selectTheme(value: string) {
  const theme = themes.find(item => item === value)
  if (theme) emit('update:modelValue', theme)
}
</script>

<style scoped>
.theme-controls { display:flex; align-items:center; justify-content:flex-end; flex-wrap:wrap; gap:var(--space-sm); margin-left:auto; }
.control-cluster { display:flex; min-width:0; max-width:100%; align-items:center; gap:var(--space-xs); }
.control-label { color:var(--content-tertiary); font-size:var(--font-size-xs); font-weight:var(--font-weight-medium); letter-spacing:var(--tracking-label); }
@media (max-width:720px) { .theme-controls { width:100%; margin-left:0; justify-content:flex-start; } }
</style>
