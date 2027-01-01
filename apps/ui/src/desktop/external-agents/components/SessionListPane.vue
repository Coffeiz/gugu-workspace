<script setup lang="ts">
import SessionStateIndicator from '@/components/common/chat/sessions/SessionStateIndicator.vue'
import SessionSourceBadge from '@/components/common/chat/sessions/SessionSourceBadge.vue'
import SessionTitleEdit from '@/components/common/chat/sessions/SessionTitleEdit.vue'
import type { ChatSessionBadge } from '@/components/common/chat/chatTypes'
import { label } from '../utils/locale'
import { computed, onMounted, ref, type PropType } from 'vue'
import { useI18n } from 'vue-i18n'
import FirstUseEmptyState from '@/components/common/layout/FirstUseEmptyState.vue'
import SearchInput from '@/components/common/controls/SearchInput.vue'
import Icon from '@/components/common/icons/Icon.vue'
import AgentDriverIcon from './AgentDriverIcon.vue'
import { createSessionTimeFormatters, formatSessionTime as formatSharedSessionTime } from '@/components/common/chat/sessions/sessionTime'
import { SESSION_LIST_STATE_LABELS } from '../utils/labels'
import type { ExternalSessionSummary } from '../types'

const { t, locale } = useI18n()
const sessionTimeFormatters = computed(() => createSessionTimeFormatters(locale.value))
function formatSessionTime(raw?: string) {
  return formatSharedSessionTime(raw, sessionTimeFormatters.value, t('chatUi.yesterday'))
}

const props = defineProps({
  sessions: {
    type: Array as PropType<readonly ExternalSessionSummary[]>,
    required: true,
  },
  selectedSessionId: {
    type: String as PropType<string | null>,
    default: null,
  },
  sessionBadges: {
    type: Object as PropType<Record<string, ChatSessionBadge>>,
    default: () => ({}),
  },
  draftIds: {
    type: Object as PropType<ReadonlySet<string>>,
    default: undefined,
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
  rename: [sessionId: string, title: string]
  deleteSession: [sessionId: string]
  'update:searchQuery': [value: string]
  'update:scrollTop': [value: number]
}>()

const listEl = ref<HTMLElement | null>(null)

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
  <!-- 复用 Mail/Contacts 中栏容器 + GuguChatSidebar 的 exp-session-item 与 hover 操作 -->
  <section class="glass-card mail-list" data-overlay-scrollbar-owner :aria-label="label('外部智能体会话列表')">
    <header class="mail-pane-toolbar ea-list-toolbar">
      <SearchInput
        :model-value="searchQuery"
        class="ea-search"
        :placeholder="label('筛选会话或目录…')"
        clearable
        @update:model-value="emit('update:searchQuery', $event)"
      />
    </header>
    <div
      ref="listEl"
      class="exp-session-list scroll-surface scroll-surface--compact"
      :class="{ 'empty-state-viewport': !sessions.length }"
      @scroll="onScroll"
    >
      <div
        v-for="session in sessions"
        :key="session.id"
        class="exp-session-item"
        role="button"
        tabindex="0"
        :class="{
          active: session.id === selectedSessionId,
          'is-running': session.state === 'running' || session.state === 'recorded' || session.state === 'stopping',
          'is-waiting': session.hasPendingInteraction || session.state === 'waiting' || session.state === 'unknown',
          'is-unread': props.sessionBadges[session.id] === 'unread',
        }"
        :aria-pressed="session.id === selectedSessionId"
        @click="emit('select', session.id)"
        @keydown.enter.self="emit('select', session.id)"
        @keydown.space.self.prevent="emit('select', session.id)"
      >
        <div class="exp-session-copy">
          <SessionTitleEdit :title="session.title" :running="session.state === 'running' || session.state === 'recorded'"
            :on-rename="title => emit('rename', session.id, title)" />
          <div class="session-meta-row">
            <AgentDriverIcon :driver-id="session.driverId" :size="11" class="exp-session-driver-icon" />
            <SessionSourceBadge v-if="session.driverId === 'gugu'" :source="session.guguSource" :group="session.guguGroup" />
            <span class="exp-session-time">{{ formatSessionTime(session.updatedAt) }}</span>
            <SessionStateIndicator v-if="props.sessionBadges[session.id] === 'unread'" state="unread" />
            <SessionStateIndicator v-if="session.hasPendingInteraction || session.state === 'waiting'" state="waiting_confirmation" />
            <span
              v-else-if="SESSION_LIST_STATE_LABELS[session.state]"
              class="exp-session-state"
              :class="`is-${session.state}`"
            >
              {{ SESSION_LIST_STATE_LABELS[session.state] }}
            </span>
          </div>
        </div>
        <button
          type="button"
          class="exp-session-del"
          :title="label('删除会话')"
          :aria-label="label('删除会话')"
          @click.stop="emit('deleteSession', session.id)"
        >
          <Icon name="action.delete" :size="12" />
        </button>
      </div>

      <FirstUseEmptyState
        v-if="!sessions.length"
        :title="searchQuery.trim() ? label('未找到匹配会话') : label('暂无会话')"
        :description="searchQuery.trim() ? label('尝试换一个关键词或切换左侧筛选') : label('点击左侧新建按钮发起任务')"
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
}

.ea-search {
  flex: 1;
  min-width: 0;
}
.exp-session-list {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-xs) var(--space-sm);
  display: flex;
  flex-direction: column;
  gap: var(--option-gap);
  min-height: 0;
}

.exp-session-item {
  min-height: 40px;
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  padding: var(--space-sm);
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background-color: transparent;
  box-shadow: none;
  color: var(--content-secondary);
  cursor: pointer;
  flex-shrink: 0;
  position: relative;
  isolation: isolate;
}

.exp-session-item::before {
  content: '';
  position: absolute;
  inset: -1px;
  z-index: -1;
  border: 1px solid var(--sidebar-item-active-border);
  border-radius: inherit;
  background: var(--gugu-chat-session-active, var(--sidebar-item-active));
  box-shadow: var(--sidebar-item-active-shadow);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--hover-motion-control);
}

.exp-session-item:hover:not(.active) {
  background: var(--gugu-chat-session-hover, var(--surface-soft));
  color: var(--content-primary);
}

.exp-session-item.active {
  --gugu-chat-session-hover: transparent;
  color: var(--gugu-chat-session-active-fg, var(--sidebar-item-active-fg));
}

.exp-session-item.active::before {
  opacity: 1;
}

.exp-session-item:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: -2px;
}

.exp-session-copy {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
}

.exp-session-item.active :deep(.exp-session-title) {
  font-weight: var(--font-weight-medium);
}

.is-unread :deep(.exp-session-title) {
  font-weight: var(--font-weight-semibold);
  color: var(--content-primary);
}

.session-meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
  min-height: 16px;
  padding-inline-end: 26px;
  line-height: 1.45;
}

.exp-session-driver-icon {
  color: var(--content-secondary);
  opacity: 0.85;
}

.exp-session-workspace {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-xs);
  line-height: 1.45;
  padding-block: 1px;
  color: var(--content-secondary);
}

.exp-session-sep {
  flex: none;
  font-size: var(--font-size-xs);
  color: var(--content-tertiary);
}

.exp-session-time {
  flex: none;
  color: var(--content-tertiary);
  font-size: var(--font-size-xs);
  line-height: 1.45;
  white-space: nowrap;
}

.exp-session-state {
  flex-shrink: 0;
  padding: 2px var(--space-xs);
  border-radius: var(--radius-compact);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  line-height: 1;
  color: var(--content-secondary);
  background: var(--surface-soft);
}

.exp-session-state.is-stopping {
  color: var(--selection-fg);
  background: var(--selection-bg);
}

.exp-session-state.is-unknown {
  color: var(--status-warning);
  background: color-mix(in srgb, var(--status-warning) 18%, transparent);
}

.exp-session-state.is-failed {
  color: var(--status-danger);
  background: var(--status-danger-bg);
}

.exp-session-del {
  width: 22px;
  height: 22px;
  border-radius: var(--radius-compact);
  border: none;
  background: transparent;
  color: var(--content-tertiary);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  position: absolute;
  inset-inline-end: var(--space-sm);
  top: 50%;
  transform: translateY(-50%);
  transition: opacity 0.14s ease, background-color 0.14s ease, color 0.14s ease;
}

.exp-session-item:is(:hover, :focus-within) :deep(.exp-session-title-wrap) {
  padding-inline-end: 52px;
}

.exp-session-item:is(:hover, :focus-within) :deep(.exp-session-rename-btn),
.exp-session-item:is(:hover, :focus-within) .exp-session-del {
  opacity: 1;
  pointer-events: auto;
}

.exp-session-del:hover {
  background: var(--status-danger-bg);
  color: var(--status-danger);
}
</style>
