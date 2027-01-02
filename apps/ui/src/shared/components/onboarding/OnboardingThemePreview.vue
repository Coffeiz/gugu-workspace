<template>
  <div class="theme-preview" inert :class="{ 'is-desktop': desktop, 'is-calendar': mode === 'calendar' }" aria-hidden="true">
    <RealApp
      :key="`${mode}:${currentLocale}`"
      :view="mode === 'calendar' ? 'calendar' : 'projects'"
      mode="shell"
      preview-only
      eager
      :fixtures="previewFixtures"
      class="theme-preview-app"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import RealApp from '@gugu/demo/RealApp'
import { createProjectFixture } from '@gugu/demo/projectFixtures'
import { createPathFileFixture } from '@gugu/demo/pathFileFixtures'
import { createCalendarFixture, mindAccess, scheduleAccess } from '@gugu/demo/workspaceFixtures'
import type { SupportedLocale } from '@/i18n/types'

withDefaults(defineProps<{ desktop?: boolean; mode?: 'board' | 'calendar' }>(), { mode: 'board' })
const { locale } = useI18n()
const currentLocale = computed(() => locale.value as SupportedLocale)
const previewFixtures = computed(() => ({
  projects: createProjectFixture,
  pathFiles: createPathFileFixture,
  calendar: createCalendarFixture,
  mind: mindAccess,
  schedule: scheduleAccess,
  locale: currentLocale.value,
}))
</script>

<style scoped>
.theme-preview {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: var(--card-radius);
  background: transparent;
}
.theme-preview-app {
  width: 100%;
}
/* 弹窗内无原生 vibrancy，显式给 mock 桌面 L0 层半透明底色与毛玻璃，透出背后的氛围背景。 */
.theme-preview :deep(.desktop-shell) {
  --desktop-l0-surface: rgb(from var(--surface-card-solid, light-dark(#fafafa, #242424)) r g b / 72%);
  background: var(--desktop-l0-surface);
  backdrop-filter: blur(24px) saturate(1.25);
  -webkit-backdrop-filter: blur(24px) saturate(1.25);
}
</style>
