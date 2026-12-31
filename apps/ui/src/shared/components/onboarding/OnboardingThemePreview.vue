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
</style>
