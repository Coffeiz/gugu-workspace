<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'
import PageLoadingState from '@/components/common/feedback/PageLoadingState.vue'
import ConnectionCards from './components/ConnectionCards.vue'
import SessionListPane from './components/SessionListPane.vue'
import SessionDetailPane from './components/SessionDetailPane.vue'
import NewSessionModal from './components/NewSessionModal.vue'
import HandoffModal from './components/HandoffModal.vue'
import { useExternalAgents } from './composables/useExternalAgents'
import type { CreateExternalSessionInput, ExternalAgentDriverId, ExternalMessage } from './types'

const agents = useExternalAgents()

const newSessionOpen = ref(false)
const handoffOpen = ref(false)
const handoffMessageRef = ref<ExternalMessage | null>(null)

onMounted(() => {
  void agents.loadInitial()
})

const filters = [
  { id: 'all', label: '全部', icon: 'navigation.list' },
  { id: 'codex', label: 'Codex', icon: 'admin.terminal' },
  { id: 'antigravity', label: 'Antigravity', icon: 'admin.robot2' },
] as const

const counts = computed<Record<'all' | ExternalAgentDriverId, number>>(() => ({
  all: agents.sessions.value.length,
  codex: agents.sessions.value.filter(item => item.driverId === 'codex').length,
  antigravity: agents.sessions.value.filter(item => item.driverId === 'antigravity').length,
}))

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

    <div v-else class="mail-columns" :class="{ 'show-reading': agents.showDetailOnNarrow.value }">
      <!-- 第一栏：对齐联系人/邮箱页面左侧导航栏 -->
      <nav class="glass-card mail-folders" data-overlay-scrollbar-owner aria-label="智能体分类与连接">
        <header class="mail-pane-toolbar ea-nav-toolbar">
          <div class="ea-nav-title-row">
            <h2>智能体</h2>
            <span v-if="agents.isMock" class="ea-mock-tag">Mock</span>
          </div>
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
            @click="agents.driverFilter.value = item.id; agents.backToListOnNarrow()"
          >
            <Icon :name="item.icon" size="sm" class="mail-nav-icon" />
            <span>{{ item.label }}</span>
            <span class="mail-nav-count">{{ counts[item.id] }}</span>
          </button>
        </div>

        <ConnectionCards
          :connections="agents.connections.value"
          :probing-driver="agents.probingDriver.value"
          @probe="agents.probe"
        />
      </nav>

      <!-- 第二栏：可检索会话列表 -->
      <SessionListPane
        :sessions="agents.filteredSessions.value"
        :selected-session-id="agents.selectedSessionId.value"
        v-model:search-query="agents.searchQuery.value"
        v-model:scroll-top="agents.listScrollTop.value"
        @select="id => agents.selectSession(id)"
      />

      <!-- 第三栏：复用 GuguChat 结构的对话详情 -->
      <SessionDetailPane
        :detail="agents.selectedDetail.value"
        :loading="agents.detailLoading.value"
        :streaming="agents.activeStreaming.value"
        v-model:draft-text="agents.draftText.value"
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
  padding: var(--space-sm) var(--page-content-inset);
}

.ea-nav-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.ea-nav-toolbar h2 {
  margin: 0;
  font-size: var(--font-size-title);
}

.ea-mock-tag {
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--action-soft);
  color: var(--primary);
  font-size: 10px;
  font-weight: 600;
}
</style>
