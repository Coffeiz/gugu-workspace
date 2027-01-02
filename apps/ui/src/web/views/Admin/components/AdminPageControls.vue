<script setup lang="ts">
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'

const page = defineModel<number>({ required: true })
defineProps<{ totalPages: number }>()
</script>

<template>
  <div class="page-controls">
    <ActionButton icon-only size="sm" variant="glass" :aria-label="$t('adminLogs.previousPage')" :disabled="page <= 1" @click="page--">
      <Icon name="action.chevron-back" size="sm" />
    </ActionButton>
    <span>{{ page }} / {{ totalPages }}</span>
    <ActionButton icon-only size="sm" variant="glass" :aria-label="$t('adminLogs.nextPage')" :disabled="page >= totalPages" @click="page++">
      <Icon name="action.chevron-next" size="sm" />
    </ActionButton>
  </div>
</template>

<style scoped>
.page-controls { display: flex; align-items: center; gap: var(--space-xs); }
.page-controls > span { font-size: var(--font-size-sm); color: var(--content-secondary); min-width: 60px; text-align: center; }
</style>
