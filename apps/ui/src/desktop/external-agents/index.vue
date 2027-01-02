<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { nativeDrivers, nativeProviders } from '@gugu/external-agents/contracts'
import { label } from './utils/locale'
import { computed, onActivated, onDeactivated, onMounted, provide, ref, watch } from 'vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import RefreshButton from '@/components/common/controls/RefreshButton.vue'
import Icon from '@/components/common/icons/Icon.vue'
import ConnectionCards from './components/ConnectionCards.vue'
import AgentDriverIcon from './components/AgentDriverIcon.vue'
import SessionListPane from './components/SessionListPane.vue'
import SessionDetailPane from './components/SessionDetailPane.vue'
import DesktopGuguChat from '../shell/components/DesktopGuguChat.vue'
import NewSessionModal from './components/NewSessionModal.vue'
import { chatHistorySnapshotsKey, useChatHistorySnapshots } from '@/components/common/chat/sessions/useChatSessions'
import { useSessionSnapshots } from '@/components/common/chat/sessions/useSessionSnapshots'
import { externalScrollKey, type SessionScrollAnchor, chatPageActiveKey, sidebarPhaseKey, sessionDraftKey } from '@/components/common/chat/sessions/sessionLifecycle'
import { externalDraftKey } from './composables/useExternalDrafts'
import { useExternalAgents } from './composables/useExternalAgents'
import { CONNECTION_STATE_LABELS } from './utils/labels'
import type { ExternalAgentDriverId, NativeDriver } from './types'

const { t } = useI18n()
const pageActive = ref(true)
const agents = useExternalAgents(undefined, false, pageActive)

provide(chatPageActiveKey, pageActive)
provide(externalScrollKey, useSessionSnapshots<string, SessionScrollAnchor | null>(24))
provide(chatHistorySnapshotsKey, useChatHistorySnapshots())
provide(externalDraftKey, agents.drafts)
provide(sidebarPhaseKey, agents.syncGuguPhase)
provide(sessionDraftKey, (id, text) => agents.drafts.patch(`gugu:${id}`, { text }))
provide('agentSessionLink', (number: number) => () => agents.openSessionNumber(number))
const props = defineProps<{ targetSession?: number }>()
const emit = defineEmits<{ ready: []; navigated: [number]; settings: [NativeDriver] }>()
watch(agents.initialLoading, loading => {
  if (!loading) emit('ready')
}, { once: true })
watch(() => props.targetSession, id => {
  if (id === undefined) return
  agents.openSessionNumber(id)
  emit('navigated', id)
}, { immediate: true })

const newSessionOpen = ref(false)

onDeactivated(() => {
  pageActive.value = false
  newSessionOpen.value = false
})
onActivated(() => { pageActive.value = true })

onMounted(() => {
  void agents.loadInitial()
})

const filters = computed(() => [
  { id: 'all', label: label('全部') },
  { id: 'gugu', label: label('咕咕') },
  ...nativeDrivers.map(id => ({ id, label: nativeProviders[id].name })),
] as const)

const counts = computed<Record<'all' | ExternalAgentDriverId, number>>(() => ({
  all: agents.sessions.value.length,
  gugu: agents.sessions.value.filter(item => item.driverId === 'gugu').length,
  workbuddy: agents.sessions.value.filter(item => item.driverId === 'workbuddy').length,
  dsh: agents.sessions.value.filter(item => item.driverId === 'dsh').length,
  minimax: agents.sessions.value.filter(item => item.driverId === 'minimax').length,
  codex: agents.sessions.value.filter(item => item.driverId === 'codex').length,
  antigravity: agents.sessions.value.filter(item => item.driverId === 'antigravity').length,
}))

const visibleFilters = computed(() => filters.value.filter(item => counts.value[item.id] > 0))
watch(counts, value => {
  if (!value[agents.driverFilter.value]) agents.driverFilter.value = 'all'
})

function connectionStateOf(driverId: ExternalAgentDriverId) {
  return agents.connections.value.find(item => item.driverId === driverId)?.state
}

const selectedGuguId = computed<number | null>(() => {
  const id = agents.selectedSessionId.value
  if (!id || !id.startsWith('gugu:')) return null
  const num = Number(id.slice(5))
  return Number.isSafeInteger(num) && num > 0 ? num : null
})

</script>

<template>
  <section v-if="!agents.initialLoading.value" id="desktop-external-agents" class="mail-page ea-page" :aria-label="label('外部智能体')">
    <!-- 三栏布局（复用 Mail/Contacts 容器）：左栏快速切换不同 Agent，中栏 GuguChat 会话列表，右栏对话详情 -->
    <div class="mail-columns" :class="{ 'show-reading': agents.showDetailOnNarrow.value }">
      <nav class="glass-card mail-folders" data-overlay-scrollbar-owner :aria-label="label('智能体分类与连接')">
        <header class="mail-pane-toolbar ea-nav-toolbar">
          <h2>{{ t('navigation.agents') }}</h2>
          <RefreshButton size="sm"
            :title="label('刷新')"
            :loading="agents.refreshing.value"
            @click="agents.refreshAll()"
          />
          <ActionButton
            icon-only size="sm"
            :aria-label="label('新建会话')"
            :title="label('新建会话')"
            :loading="agents.creating.value"
            @click="newSessionOpen = true"
          >
            <Icon name="action.add" size="sm" />
          </ActionButton>
        </header>

        <div class="mail-pane-scroll scroll-surface">
          <button
            v-for="item in visibleFilters"
            :key="item.id"
            type="button"
            class="mail-nav-row"
            :aria-pressed="agents.driverFilter.value === item.id"
            :title="item.id !== 'all' && connectionStateOf(item.id) ? `${item.label} · ${CONNECTION_STATE_LABELS[connectionStateOf(item.id)!]}` : item.label"
            @click="agents.driverFilter.value = item.id; agents.backToListOnNarrow()"
          >
            <Icon v-if="item.id === 'all'" name="navigation.list" size="sm" class="mail-nav-icon" />
            <AgentDriverIcon v-else :driver-id="item.id" :size="14" class="mail-nav-icon" />
            <span class="mail-nav-label">{{ item.label }}</span>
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
        <ConnectionCards :connections="agents.connections.value.filter(c => c.driverId !== 'gugu' && c.enabled !== false)"
          :refreshing="agents.refreshing.value" :selected="agents.selectedDetail.value"
          :changing-mcp="agents.changingMcp.value" @toggle-mcp="agents.toggleMcp"
          @settings="emit('settings', $event)"
          :logging-in="agents.loggingIn.value" @login="agents.probe($event, true, true)" @reconnect="agents.probe"
          @retry-usage="id => agents.refreshUsage(id, true)" />
      </nav>

      <SessionListPane
        :sessions="agents.filteredSessions.value"
        :selected-session-id="agents.selectedSessionId.value"
        :session-badges="agents.sessionBadges.value"
        :draft-ids="agents.draftIds.value"
        v-model:search-query="agents.searchQuery.value"
        v-model:scroll-top="agents.listScrollTop.value"
        @select="id => agents.selectSession(id)"
        @rename="agents.renameSession"
        @delete-session="id => agents.deleteSession(id)"
      />

      <!-- 选中内置咕咕会话时，直接内嵌真实 GuguChat 面板（完整复用工具卡、Subagent、工作区、模型、权限、表格与智能视图） -->
      <section v-if="selectedGuguId !== null" class="glass-card mail-content ea-embedded-host" :aria-label="label('咕咕会话')">
        <DesktopGuguChat embedded :embedded-session-id="selectedGuguId" />
      </section>

      <SessionDetailPane
        v-else
        :detail="agents.displayedDetail.value"
        :summary="agents.sessions.value.find(item => item.id === agents.selectedSessionId.value) ?? null"
        :detail-from-cache="agents.detailFromCache.value"
        :connection="agents.selectedConnection.value"
        :loading="agents.detailLoading.value"
        v-model:draft-text="agents.draftText.value"
        :can-send="agents.canSendInSelected.value"
        :can-configure="agents.canConfigureSelected.value"
        :reconciling="agents.reconciling.value"
        @back="agents.backToListOnNarrow"
        @rename="agents.renameSession"
        @select-model="agents.selectModel"
        :send="agents.sendCurrentMessage"
        :change-queue="agents.changeQueue"
        :saving-preference="agents.savingPreference.value"
        :switching-workspace="agents.switchingWorkspace.value"
        :creating="agents.opening.value"
        @toggle-approval="agents.toggleApproval"
        @workspace="agents.switchWorkspace"
        @cancel="agents.cancelCurrentTurn"
        @reconcile="agents.reconcileCurrentSession"
        :respond="agents.respondInteraction"
      />
    </div>

    <NewSessionModal
      :show="newSessionOpen"
      :connections="agents.connections.value"
      @close="newSessionOpen = false"
      :list-models="agents.listModels"
      :create="(input, model) => agents.createSession(input, false, model)"
      :apply-model="agents.setInitialModel"
    />
  </section>
</template>

<style scoped src="@/views/Mail/mail-layout.css"></style>
<style scoped>
.ea-nav-toolbar {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
}

.ea-nav-toolbar h2 {
  margin: 0;
  margin-inline-end: auto;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  line-height: 1.4;
  white-space: nowrap;
}

.ea-nav-state-tag {
  margin-inline-start: auto;
  flex: none;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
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

.ea-embedded-host {
  --gugu-chat-header-height: var(--panel-toolbar-height);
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
