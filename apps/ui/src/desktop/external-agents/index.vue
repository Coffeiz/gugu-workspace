<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'
import PageLoadingState from '@/components/common/feedback/PageLoadingState.vue'
import AgentDriverIcon from './components/AgentDriverIcon.vue'
import SessionListPane from './components/SessionListPane.vue'
import SessionDetailPane from './components/SessionDetailPane.vue'
import DesktopGuguChat from '../shell/components/DesktopGuguChat.vue'
import NewSessionModal from './components/NewSessionModal.vue'
import HandoffModal from './components/HandoffModal.vue'
import { useExternalAgents } from './composables/useExternalAgents'
import { CONNECTION_STATE_LABELS } from './utils/labels'
import type { CreateExternalSessionInput, ExternalAgentDriverId, ExternalMessage } from './types'

const agents = useExternalAgents()

const newSessionOpen = ref(false)
const handoffOpen = ref(false)
const handoffMessageRef = ref<ExternalMessage | null>(null)

onMounted(() => {
  void agents.loadInitial()
})

const filters = [
  { id: 'all', label: '全部' },
  { id: 'gugu', label: '咕咕' },
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Antigravity' },
] as const

const counts = computed<Record<'all' | ExternalAgentDriverId, number>>(() => ({
  all: agents.sessions.value.length,
  gugu: agents.sessions.value.filter(item => item.driverId === 'gugu').length,
  codex: agents.sessions.value.filter(item => item.driverId === 'codex').length,
  antigravity: agents.sessions.value.filter(item => item.driverId === 'antigravity').length,
}))

function connectionStateOf(driverId: ExternalAgentDriverId) {
  return agents.connections.value.find(item => item.driverId === driverId)?.state
}

const selectedGuguId = computed<number | null>(() => {
  const id = agents.selectedSessionId.value
  if (!id || !id.startsWith('gugu:')) return null
  const num = Number(id.slice(5))
  return Number.isSafeInteger(num) && num > 0 ? num : null
})

async function handleCreate(input: CreateExternalSessionInput) {
  newSessionOpen.value = false
  await agents.createSession(input)
}

function openHandoff(message: ExternalMessage) {
  handoffMessageRef.value = message
  handoffOpen.value = true
}

async function confirmHandoff(payload: { targetSessionId: string; excerpt: string }) {
  const source = handoffMessageRef.value
  handoffOpen.value = false
  if (!source) return
  await agents.handoffMessage(source, payload.targetSessionId, payload.excerpt)
}
</script>

<template>
  <section id="desktop-external-agents" class="mail-page ea-page" aria-label="外部智能体">
    <PageLoadingState v-if="agents.initialLoading.value" />

    <!-- 三栏布局（复用 Mail/Contacts 容器）：左栏快速切换不同 Agent，中栏 GuguChat 会话列表，右栏对话详情 -->
    <div v-else class="mail-columns" :class="{ 'show-reading': agents.showDetailOnNarrow.value }">
      <nav class="glass-card mail-folders" data-overlay-scrollbar-owner aria-label="智能体分类与连接">
        <header class="mail-pane-toolbar ea-nav-toolbar">
          <h2>智能体</h2>
          <ActionButton
            fit
            class="toolbar-icon-action"
            aria-label="新建外部智能体任务"
            title="新建任务"
            @click="newSessionOpen = true"
          >
            <Icon name="action.add" size="sm" />
          </ActionButton>
        </header>

        <div class="mail-pane-scroll scroll-surface">
          <button
            v-for="item in filters"
            :key="item.id"
            type="button"
            class="mail-nav-row"
            :aria-pressed="agents.driverFilter.value === item.id"
            :title="item.id !== 'all' && connectionStateOf(item.id) ? `${item.label} · ${CONNECTION_STATE_LABELS[connectionStateOf(item.id)!]}` : item.label"
            @click="agents.driverFilter.value = item.id; agents.backToListOnNarrow()"
          >
            <Icon v-if="item.id === 'all'" name="navigation.list" size="sm" class="mail-nav-icon" />
            <AgentDriverIcon v-else :driver-id="item.id" :size="14" class="mail-nav-icon" />
            <span class="ea-nav-label">{{ item.label }}</span>
            <span
              v-if="item.id !== 'all' && connectionStateOf(item.id) && connectionStateOf(item.id) !== 'available'"
              class="ea-nav-state-tag"
              :class="`is-${connectionStateOf(item.id)}`"
            >
              {{ CONNECTION_STATE_LABELS[connectionStateOf(item.id)!] }}
            </span>
            <span v-else class="mail-nav-count">{{ counts[item.id] }}</span>
          </button>
        </div>
      </nav>

      <SessionListPane
        :sessions="agents.filteredSessions.value"
        :selected-session-id="agents.selectedSessionId.value"
        v-model:search-query="agents.searchQuery.value"
        v-model:scroll-top="agents.listScrollTop.value"
        @select="id => agents.selectSession(id)"
        @unlink="id => agents.unlinkSession(id)"
      />

      <!-- 选中内置咕咕会话时，直接内嵌真实 GuguChat 面板（完整复用工具卡、Subagent、工作区、模型、权限、表格与智能视图） -->
      <section v-if="selectedGuguId !== null" class="glass-card mail-content ea-embedded-host" aria-label="咕咕会话">
        <DesktopGuguChat embedded :embedded-session-id="selectedGuguId" />
      </section>

      <SessionDetailPane
        v-else
        :detail="agents.selectedDetail.value"
        :connection="agents.selectedConnection.value"
        :loading="agents.detailLoading.value"
        :streaming="agents.activeStreaming.value"
        v-model:draft-text="agents.draftText.value"
        :attachments="agents.pendingAttachments.value"
        :can-send="agents.canSendInSelected.value"
        :reconciling="agents.reconciling.value"
        :can-handoff="agents.otherSessionsForHandoff.value.length > 0"
        @back="agents.backToListOnNarrow"
        @send="agents.sendCurrentMessage"
        @cancel="agents.cancelCurrentTurn"
        @reconcile="agents.reconcileCurrentSession"
        @unlink="agents.unlinkCurrentSession"
        @handoff="openHandoff"
        @respond="agents.respondInteraction"
        @add-files="agents.addFiles"
        @add-voice="agents.addMockVoice"
        @remove-attachment="agents.removeAttachment"
        @select-model="agents.selectModel"
      />
    </div>

    <NewSessionModal
      :show="newSessionOpen"
      :connections="agents.connections.value"
      @close="newSessionOpen = false"
      @create="handleCreate"
    />

    <HandoffModal
      :show="handoffOpen"
      :source-message="handoffMessageRef"
      :targets="agents.otherSessionsForHandoff.value"
      @close="handoffOpen = false"
      @confirm="confirmHandoff"
    />
  </section>
</template>

<style scoped src="@/views/Mail/mail-layout.css"></style>
<style scoped>
.ea-nav-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-xs);
}

.ea-nav-toolbar h2 {
  margin: 0;
  font-size: var(--font-size-title);
  font-weight: 650;
  line-height: 1.4;
  white-space: nowrap;
}

.ea-nav-toolbar :deep(.toolbar-icon-action) {
  flex: none;
}

.ea-nav-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.45;
}

.ea-nav-state-tag {
  margin-inline-start: auto;
  flex: none;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  font-size: 10px;
  font-weight: 600;
  background: var(--surface-soft);
  color: var(--content-secondary);
}

.ea-nav-state-tag.is-needs_login,
.ea-nav-state-tag.is-incompatible {
  color: var(--status-warning);
  background: color-mix(in srgb, var(--status-warning) 16%, transparent);
}

.ea-nav-state-tag.is-error,
.ea-nav-state-tag.is-not_installed {
  color: var(--status-danger);
  background: var(--status-danger-bg);
}

.ea-nav-toolbar h2 {
  margin: 0;
  font-size: var(--font-size-title);
  line-height: 1.45;
}

.ea-mock-tag {
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--action-soft);
  color: var(--primary);
  font-size: 10px;
  font-weight: 600;
}

.ea-embedded-host {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
