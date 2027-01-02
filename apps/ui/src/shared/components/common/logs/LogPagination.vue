<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = withDefaults(defineProps<{
  page: number
  totalPages?: number
  hasMore?: boolean
  knownTotal?: boolean
  loading?: boolean
  summary?: string
  pageSize?: number
  pageSizeOptions?: number[]
  pageSizeLabel?: (count: number) => string
}>(), {
  totalPages: 1,
  hasMore: false,
  knownTotal: false,
  loading: false,
  summary: '',
  pageSizeOptions: () => [],
})

const emit = defineEmits<{
  prev: []
  next: []
  'update:pageSize': [value: number]
}>()

const { t } = useI18n()

const label = computed(() =>
  props.knownTotal
    ? `${props.page} / ${Math.max(1, props.totalPages)}`
    : t('adminLogs.page', { page: Math.max(1, props.page) }),
)
</script>

<template>
  <div class="log-pagination">
    <div class="log-pagination__side log-pagination__side--left">
      <span v-if="summary" class="log-pagination__summary">{{ summary }}</span>
    </div>
    <div class="log-pagination__controls">
      <button
        class="log-pg-btn"
        type="button"
        :disabled="loading || page <= 1"
        aria-label="上一页"
        @click="emit('prev')"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <path d="M9 11L5 7l4-4" />
        </svg>
      </button>
      <span class="log-pg-info">{{ label }}</span>
      <button
        class="log-pg-btn"
        type="button"
        :disabled="loading || (page >= totalPages && !hasMore)"
        aria-label="下一页"
        @click="emit('next')"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <path d="M5 11l4-4-4-4" />
        </svg>
      </button>
    </div>
    <div class="log-pagination__side log-pagination__side--right">
      <select
        v-if="pageSize !== undefined && pageSizeOptions.length"
        :value="pageSize"
        class="log-pg-select"
        @change="emit('update:pageSize', Number(($event.target as HTMLSelectElement).value))"
      >
        <option v-for="option in pageSizeOptions" :key="option" :value="option">
          {{ pageSizeLabel ? pageSizeLabel(option) : `${option} / 页` }}
        </option>
      </select>
    </div>
  </div>
</template>

<style scoped>
.log-pagination {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: var(--space-md);
  padding: var(--space-md) var(--admin-page-inset) var(--admin-page-bottom);
  flex-shrink: 0;
}
.log-pagination__side { display: flex; align-items: center; min-width: 0; }
.log-pagination__side--right { justify-content: flex-end; }
.log-pagination__summary { font-size: var(--font-size-sm); color: var(--content-tertiary); white-space: nowrap; }
.log-pagination__controls { display: flex; align-items: center; justify-content: center; gap: var(--space-sm); }
.log-pg-btn {
  width: 30px;
  height: 30px;
  border-radius: var(--radius-compact, 6px);
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(255, 255, 255, 0.09);
  background: rgba(255, 255, 255, 0.05);
  color: var(--content-secondary);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.log-pg-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.1); color: var(--content-primary); }
.log-pg-btn:disabled { opacity: 0.3; cursor: default; }
.log-pg-info {
  min-width: 60px;
  text-align: center;
  font-size: var(--font-size-sm);
  color: var(--content-tertiary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.log-pg-select {
  height: var(--control-height-sm);
  padding: 0 var(--space-sm);
  border-radius: var(--radius-compact, 6px);
  border: 1px solid var(--input-border);
  background: var(--input-bg);
  color: var(--content-secondary);
  font-size: var(--font-size-sm);
  cursor: pointer;
  outline: none;
}
</style>
