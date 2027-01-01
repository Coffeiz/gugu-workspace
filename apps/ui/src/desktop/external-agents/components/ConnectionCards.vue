<script setup lang="ts">
import { loginLabel, manual } from '../utils/login'
import { label, local } from '../utils/locale'
import { nativeProviders } from '@gugu/external-agents/contracts'
import { computed, type PropType } from 'vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'
import HarnessUsageIndicator from './HarnessUsageIndicator.vue'
import AgentDriverIcon from './AgentDriverIcon.vue'
import { CONNECTION_STATE_LABELS } from '../utils/labels'
import type { ExternalAgentConnection, ExternalSessionDetail, ExternalAgentDriverId, NativeDriver } from '../types'

const props = defineProps({
  connections: {
    type: Array as PropType<readonly ExternalAgentConnection[]>,
    required: true,
  },
  refreshing: Boolean,
  changingMcp: String as PropType<ExternalAgentDriverId | null>,
  loggingIn: String as PropType<ExternalAgentDriverId | null>,
  selected: Object as PropType<ExternalSessionDetail | null>,
})

// 仅展示本地存在的外部智能体（排除未安装），按名称字母序固定排列，避免随探测完成时间跳动。
const sortedConnections = computed(() =>
  props.connections
    .filter(conn => conn.driverId !== 'gugu' && conn.state !== 'not_installed')
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'en', { sensitivity: 'base' })),
)

const emit = defineEmits<{
  login: [driver: ExternalAgentDriverId]
  retryUsage: [driver: NativeDriver]
  settings: [driver: NativeDriver]
  reconnect: [driver: ExternalAgentDriverId]
  toggleMcp: [connection: ExternalAgentConnection]
}>()

function mcpLabel(conn: ExternalAgentConnection) {
  const action = conn.mcpEnabled
    ? local('停用咕咕 MCP', 'Disable Gugu MCP', 'Gugu MCP を無効にする')
    : local('启用咕咕 MCP', 'Enable Gugu MCP', 'Gugu MCP を有効にする')
  return conn.displayName + ' · ' + action
}
</script>

<template>
  <section v-if="sortedConnections.length" class="ea-conn-section" :aria-label="label('本机连接状态')">
    <div v-for="conn in sortedConnections" :key="conn.driverId" class="ea-conn-row">
      <button type="button" class="ea-conn-name" :title="local('智能体设置', 'Agent settings', 'エージェント設定')"
        @click="conn.driverId !== 'gugu' && emit('settings', conn.driverId)">
        <span class="ea-conn-icon-wrap" :class="`is-${conn.state}`">
          <AgentDriverIcon :driver-id="conn.driverId" :size="13" />
        </span>
        <span class="ea-conn-label">{{ conn.displayName }}</span>
      </button>
      <div v-if="conn.state === 'available'" class="ea-conn-actions">
        <small class="ea-conn-meta">
          <span class="ea-conn-dot" aria-hidden="true" />
          {{ CONNECTION_STATE_LABELS[conn.state] }}
        </small>
        <button v-if="conn.driverId !== 'gugu'" type="button" class="ea-conn-mcp"
          :aria-pressed="!!conn.mcpEnabled" :aria-label="mcpLabel(conn)" :title="mcpLabel(conn)"
          :disabled="!!changingMcp || refreshing" @click="emit('toggleMcp', conn)">
          <Icon :name="conn.mcpEnabled ? 'resource.mcp-enabled' : 'resource.mcp'" :size="14" aria-hidden="true" />
        </button>
        <HarnessUsageIndicator v-if="conn.showUsage !== false && conn.driverId !== 'gugu' && nativeProviders[conn.driverId].usageInterval"
          :wallet="conn.driverId === 'dsh'" @retry="emit('retryUsage', conn.driverId)"
          :state="conn.usageState" :name="conn.displayName"
          :model="selected?.driverId === conn.driverId ? selected.selectedModelId : undefined" />
      </div>
      <div v-else-if="conn.state === 'unchecked' && refreshing" class="ea-conn-actions">
        <small class="ea-conn-meta">
          <Icon name="status.loading" :size="12" aria-hidden="true" />
          {{ local('检测中…', 'Checking…', '確認中…') }}
        </small>
      </div>
      <div v-else-if="conn.state === 'not_installed' || conn.state === 'incompatible' || conn.state === 'error'" class="ea-conn-actions">
        <small class="ea-conn-meta" :title="label(conn.installHint)">{{ CONNECTION_STATE_LABELS[conn.state] }}</small>
      </div>
      <ActionButton v-else fit variant="secondary" class="ea-connect"
        :title="[CONNECTION_STATE_LABELS[conn.state], label(conn.installHint)].filter(Boolean).join(' · ')"
        :disabled="refreshing || ((manual(conn.driverId) || conn.driverId === 'minimax') && !!loggingIn)"
        @click="conn.state !== 'unchecked' && (manual(conn.driverId) || conn.driverId === 'minimax') ? emit('login', conn.driverId) : emit('reconnect', conn.driverId)">
        {{ loggingIn === conn.driverId ? local('等待授权', 'Authorizing…', '認証中') : loginLabel(conn) }}
      </ActionButton>
    </div>
  </section>
</template>

<style scoped>
.ea-conn-section {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  padding: var(--space-xs) var(--space-sm) var(--space-sm);
  border-top: 1px solid var(--content-divider);
}

.ea-conn-row {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
  padding: var(--space-xs) 6px;
  border-radius: var(--radius-xs);
  transition: background-color var(--motion-hover-control) var(--motion-ease-standard);
}

.ea-conn-row:hover,
.ea-conn-row:has(.ea-conn-name:focus-visible) {
  background-color: var(--surface-soft);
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

.ea-conn-name:focus-visible {
  outline: 2px solid var(--border-focus);
  outline-offset: 2px;
}
.ea-conn-row:hover .ea-conn-name,
.ea-conn-name:focus-visible {
  color: var(--sidebar-item-active-fg);
}
.ea-conn-name {
  border: none;
  background: transparent;
  cursor: pointer;
  text-align: left;
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  padding: 0;
  border-radius: var(--radius-xs);
  color: var(--content-primary);
  transition: color var(--motion-hover-control) var(--motion-ease-standard);
  flex: 1 1 0;
  min-width: 0;
}

.ea-conn-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  line-height: 1.5;
  padding-block: 1px;
}

.ea-conn-meta {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  font-size: var(--font-size-xs);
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

.ea-conn-mcp {
  flex: none;
  display: grid;
  place-items: center;
  inline-size: 22px;
  block-size: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs);
  background-color: transparent;
  color: var(--content-secondary);
  cursor: pointer;
  transition: background-color var(--hover-motion-control), color var(--hover-motion-control);
}
.ea-conn-mcp:hover:not(:disabled) { background-color: var(--surface-soft); color: var(--content-primary); }
.ea-conn-mcp[aria-pressed="true"] { color: var(--status-success); }
.ea-conn-mcp[aria-pressed="true"]:hover:not(:disabled) { background-color: var(--status-success-bg); }
.ea-conn-mcp:disabled { cursor: default; opacity: 0.5; }
</style>
