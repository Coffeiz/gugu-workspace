<script setup lang="ts">
import { onMounted, ref, type PropType } from 'vue'
import FirstUseEmptyState from '@/components/common/layout/FirstUseEmptyState.vue'
import SearchInput from '@/components/common/controls/SearchInput.vue'
import Icon from '@/components/common/icons/Icon.vue'
import type { ExternalDeliveryState, ExternalSessionSummary } from '../types'

const props = defineProps({
  sessions: {
    type: Array as PropType<readonly ExternalSessionSummary[]>,
    required: true,
  },
  selectedSessionId: {
    type: String as PropType<string | null>,
    default: null,
  },
  searchQuery: {
    type: String,
    required: true,
  },
  scrollTop: {
    type: Number,
    default: 0,
  },
})

const emit = defineEmits<{
  select: [sessionId: string]
  'update:searchQuery': [value: string]
  'update:scrollTop': [value: number]
}>()

const listEl = ref<HTMLElement | null>(null)

const stateLabels: Record<ExternalDeliveryState, string> = {
  idle: '空闲',
  recorded: '已登记',
  running: '执行中',
  waiting: '待确认',
  stopping: '停止中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已停止',
  unknown: '待核对',
}

onMounted(() => {
  if (listEl.value && props.scrollTop > 0) {
    listEl.value.scrollTop = props.scrollTop
  }
})

function onScroll(event: Event) {
  emit('update:scrollTop', (event.target as HTMLElement).scrollTop)
}
</script>

<template>
  <section class="glass-card mail-list" data-overlay-scrollbar-owner aria-label="外部智能体会话列表">
    <header class="mail-pane-toolbar ea-list-toolbar">
      <SearchInput
        :model-value="searchQuery"
        class="ea-search"
        placeholder="筛选会话或目录…"
        clearable
        @update:model-value="emit('update:searchQuery', $event)"
      />
    </header>
    <div
      ref="listEl"
      class="ea-list-scroll scroll-surface"
      :class="{ 'empty-state-viewport': !sessions.length }"
      @scroll="onScroll"
    >
      <div
        v-for="session in sessions"
        :key="session.id"
        class="ea-row selectable-list-card"
        :class="{ selected: session.id === selectedSessionId }"
      >
        <button
          type="button"
          class="ea-row-btn"
          :aria-pressed="session.id === selectedSessionId"
          @click="emit('select', session.id)"
        >
          <span class="ea-row-avatar" :class="`is-${session.driverId}`" aria-hidden="true">
            <Icon :name="session.driverId === 'codex' ? 'admin.terminal' : 'admin.robot2'" size="sm" />
          </span>
          <span class="ea-row-copy">
            <span class="ea-row-top">
              <strong class="ea-row-title">{{ session.title }}</strong>
              <span class="ea-row-state" :class="`is-${session.state}`">
                {{ stateLabels[session.state] }}
              </span>
            </span>
            <small class="ea-row-meta">{{ session.workspace }}</small>
          </span>
        </button>
      </div>
      <FirstUseEmptyState
        v-if="!sessions.length"
        :title="searchQuery.trim() ? '未找到匹配会话' : '暂无关联会话'"
        :description="searchQuery.trim() ? '尝试换一个关键词或切换左侧筛选' : '点击左侧新建按钮发起任务'"
      >
        <template #icon><Icon name="admin.robot2" size="lg" /></template>
      </FirstUseEmptyState>
    </div>
  </section>
</template>

<style scoped src="@/views/Mail/mail-layout.css"></style>
<style scoped>
.ea-list-toolbar {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  padding: var(--space-sm) var(--page-content-inset);
}

.ea-search {
  flex: 1;
  min-width: 0;
}

.ea-list-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--page-content-inset);
}

.ea-row {
  display: flex;
  align-items: center;
  min-width: 0;
  padding: var(--space-sm);
  margin-block-end: var(--space-xs);
}

.ea-row-btn {
  flex: 1;
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.ea-row-btn:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: -2px;
}

.ea-row-avatar {
  display: grid;
  place-items: center;
  flex: none;
  inline-size: 36px;
  block-size: 36px;
  border-radius: 50%;
  background: var(--action-soft);
  color: var(--action-primary);
}

.ea-row-copy {
  flex: 1;
  display: grid;
  gap: 2px;
  min-width: 0;
}

.ea-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-xs);
  min-width: 0;
}

.ea-row-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-sm);
  line-height: var(--line-height-body);
}

.ea-row-meta {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-xs);
  color: var(--content-secondary);
}

.ea-row-state {
  flex: none;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  font-size: 11px;
  font-weight: 600;
  background: var(--surface-soft);
  color: var(--content-secondary);
}

.ea-row-state.is-running,
.ea-row-state.is-recorded,
.ea-row-state.is-stopping {
  background: color-mix(in srgb, var(--primary) 16%, transparent);
  color: var(--primary);
}

.ea-row-state.is-waiting,
.ea-row-state.is-unknown {
  background: color-mix(in srgb, var(--status-warning) 18%, transparent);
  color: var(--status-warning);
}

.ea-row-state.is-completed {
  background: color-mix(in srgb, var(--status-success) 15%, transparent);
  color: var(--status-success);
}

.ea-row-state.is-failed {
  background: var(--status-danger-bg);
  color: var(--status-danger);
}
</style>
