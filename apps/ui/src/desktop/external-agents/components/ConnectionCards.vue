<script setup lang="ts">
import { label, local } from '../utils/locale'
import { nativeProviders } from '@gugu/external-agents/contracts'
import type { PropType } from 'vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'
import HarnessUsageIndicator from './HarnessUsageIndicator.vue'
import AgentDriverIcon from './AgentDriverIcon.vue'
import { CONNECTION_STATE_LABELS } from '../utils/labels'
import type { ExternalAgentConnection, ExternalSessionDetail, ExternalAgentDriverId, NativeDriver } from '../types'

defineProps({
  connections: {
    type: Array as PropType<readonly ExternalAgentConnection[]>,
    required: true,
  },
  changingMcp: String as PropType<ExternalAgentDriverId | null>,
  refreshing: Boolean,
  loggingIn: Boolean,
  locating: Boolean,
  selected: Object as PropType<ExternalSessionDetail | null>,
})

const emit = defineEmits<{
  login: []
  retryUsage: [driver: NativeDriver]
  locate: [driver: ExternalAgentDriverId]
  reconnect: [driver: ExternalAgentDriverId]
  toggleMcp: [conn: ExternalAgentConnection]
}>()

function locateLabel(conn: ExternalAgentConnection) {
  return conn.displayName + ' · ' + local('选择应用或命令行程序', 'Choose app or CLI', 'アプリまたは CLI を選択')
}

function loginLabel(conn: ExternalAgentConnection) {
  const { state } = conn
  if (conn.driverId !== 'workbuddy') return local('连接', 'Connect', '接続')
  if (state === 'error') return local('重试', 'Retry', '再試行')
  if (state === 'needs_login') return local('重新登录', 'Sign in again', '再ログイン')
  return local('微信登录', 'WeChat login', 'WeChat ログイン')
}

function mcpLabel(conn: ExternalAgentConnection) {
  const text = conn.mcpEnabled
    ? local('停用咕咕 MCP', 'Disable Gugu MCP', 'Gugu MCP を無効にする')
    : local('启用咕咕 MCP', 'Enable Gugu MCP', 'Gugu MCP を有効にする')
  return conn.displayName + ' · ' + text
}
</script>

<template>
  <section v-if="connections.length" class="ea-conn-section" :aria-label="label('本机连接状态')">
    <div v-for="conn in connections" :key="conn.driverId" class="ea-conn-row">
      <span class="ea-conn-icon-wrap" :class="`is-${conn.state}`">
        <AgentDriverIcon :driver-id="conn.driverId" :size="13" />
      </span>
      <strong class="ea-conn-name" :title="conn.displayName">{{ conn.displayName }}</strong>
      <div v-if="conn.state === 'available'" class="ea-conn-actions">
        <small class="ea-conn-meta">
          <span class="ea-conn-dot" aria-hidden="true" />
          {{ CONNECTION_STATE_LABELS[conn.state] }}
        </small>
        <button
          type="button"
          class="ea-conn-action"
          :aria-pressed="!!conn.mcpEnabled"
          :disabled="!!changingMcp || refreshing"
          :title="mcpLabel(conn)"
          :aria-label="mcpLabel(conn)"
          @click="emit('toggleMcp', conn)"
        >
          <Icon :name="conn.mcpEnabled ? 'resource.mcp-enabled' : 'resource.mcp'" size="sm" />
        </button>
        <HarnessUsageIndicator v-if="conn.driverId !== 'gugu' && nativeProviders[conn.driverId].usageInterval"
          :wallet="conn.driverId === 'dsh'" @retry="emit('retryUsage', conn.driverId)"
          :state="conn.usageState" :name="conn.displayName"
          :model="selected?.driverId === conn.driverId ? selected.selectedModelId : undefined" />
      </div>
      <div v-else-if="conn.state === 'not_installed' || conn.state === 'incompatible' || conn.state === 'error'" class="ea-conn-actions">
        <small class="ea-conn-meta" :title="label(conn.installHint)">{{ CONNECTION_STATE_LABELS[conn.state] }}</small>
        <button type="button" class="ea-conn-action" :disabled="refreshing || locating"
          :aria-label="locateLabel(conn)" :title="locateLabel(conn)" @click="emit('locate', conn.driverId)">
          <Icon name="file.folder-open" size="sm" />
        </button>
        <button type="button" class="ea-conn-action" :disabled="refreshing || locating"
          :aria-label="local('重新检测', 'Detect again', '再検出')" :title="local('重新检测', 'Detect again', '再検出')"
          @click="emit('reconnect', conn.driverId)">
          <Icon name="action.refresh" size="sm" />
        </button>
      </div>
      <ActionButton v-else fit variant="secondary" class="ea-connect"
        :title="[CONNECTION_STATE_LABELS[conn.state], label(conn.installHint)].filter(Boolean).join(' · ')"
        :disabled="refreshing || (conn.driverId === 'workbuddy' && loggingIn)"
        @click="conn.driverId === 'workbuddy' ? emit('login') : emit('reconnect', conn.driverId)">
        {{ conn.driverId === 'workbuddy' && loggingIn ? local('等待授权', 'Authorizing…', '認証中') : loginLabel(conn) }}
      </ActionButton>
    </div>
  </section>
</template>

<style scoped>
.ea-conn-section {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: var(--space-xs) var(--space-sm) var(--space-sm);
  border-top: 1px solid var(--content-divider);
}

.ea-conn-row {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
  padding: 2px 4px;
}

.ea-conn-icon-wrap {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--surface-soft);
  color: var(--content-primary);
}

.ea-conn-row .ea-connect {
  height: 24px;
  min-height: 24px;
  padding: 0 var(--space-sm);
  font-size: var(--font-size-xs);
  border-radius: var(--radius-pill);
}

.ea-conn-name {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-xs);
  font-weight: 600;
  line-height: 1.5;
  padding-block: 1px;
  color: var(--content-primary);
}

.ea-conn-meta {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--content-secondary);
}

.ea-conn-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--status-success);
}

.ea-conn-actions {
  display: flex;
  align-items: center;
  gap: var(--option-gap);
}

.ea-conn-action {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--content-secondary);
  cursor: pointer;
  transition: background-color var(--hover-motion-control), color var(--hover-motion-control);
}

.ea-conn-action:hover:not(:disabled) {
  background: var(--sidebar-item-hover);
  color: var(--content-primary);
}

.ea-conn-action[aria-pressed="true"] {
  color: var(--status-success);
}

.ea-conn-action[aria-pressed="true"]:hover:not(:disabled) {
  background: var(--status-success-bg);
  color: var(--status-success);
}

.ea-conn-action:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
