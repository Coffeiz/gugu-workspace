<script setup lang="ts">
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'

const emit = defineEmits<{ save: []; archive: []; delete: [] }>()
</script>

<template>
  <div class="float-actions">
    <ActionButton flat icon-only class="save-float-btn" variant="success" :title="$t('pageUi.saveClose')" :aria-label="$t('pageUi.saveClose')" @click="emit('save')">
      <Icon name="status.success" :size="14" />
    </ActionButton>
    <ActionButton flat icon-only class="archive-float-btn" variant="secondary" :title="$t('projects.archived')" :aria-label="$t('projects.archived')" @click="emit('archive')">
      <Icon name="action.archive" :size="14" />
    </ActionButton>
    <ActionButton flat icon-only class="del-float-btn" variant="danger" :title="$t('common.actions.delete')" :aria-label="$t('common.actions.delete')" @click="emit('delete')">
      <Icon name="action.delete" :size="14" />
    </ActionButton>
  </div>
</template>

<style scoped>
.float-actions {
  position: absolute; bottom: 14px; right: 14px; z-index: 10;
  display: flex; gap: var(--space-xs); align-items: center;
}
</style>
