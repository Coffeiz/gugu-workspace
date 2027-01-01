<template>
  <img v-if="src && !failed" loading="lazy" decoding="async" referrerpolicy="no-referrer"
    :src="src" :alt="alt" :title="title" @error="failed = true" />
  <span v-else class="image-error">
    <Icon name="file.image" :size="16" />
    <span>{{ alt ? alt + ' · ' : '' }}{{ t(src ? 'viewerUi.imageLoadFailed' : 'pageUi.imageAddressUnavailable') }}</span>
    <ActionButton v-if="src" variant="secondary" size="sm" flat fit @click.stop.prevent="failed = false">
      {{ t('pageUi.retry') }}
    </ActionButton>
  </span>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'

defineProps<{ src?: string; alt: string; title?: string }>()
const failed = ref(false)
const { t } = useI18n()
</script>

<style scoped>
.image-error {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-sm);
  padding: var(--space-xs) var(--space-sm);
  max-width: 100%;
  box-sizing: border-box;
  border-radius: var(--radius-sm);
  background: var(--surface-card-solid);
  color: var(--content-secondary);
  font-size: var(--font-size-ui);
  overflow-wrap: anywhere;
}
</style>
