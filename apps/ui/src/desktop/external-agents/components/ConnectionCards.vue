<script setup lang="ts">
import { loginLabel, manual } from '../utils/login'
import { label, local } from '../utils/locale'
import { nativeProviders } from '@gugu/external-agents/contracts'
import type { PropType } from 'vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import HarnessUsageIndicator from './HarnessUsageIndicator.vue'
import AgentDriverIcon from './AgentDriverIcon.vue'
import { CONNECTION_STATE_LABELS } from '../utils/labels'
import type { ExternalAgentConnection, ExternalSessionDetail, ExternalAgentDriverId, NativeDriver } from '../types'

defineProps({
  connections: {
    type: Array as PropType<readonly ExternalAgentConnection[]>,
    required: true,
  },
  refreshing: Boolean,
  loggingIn: String as PropType<ExternalAgentDriverId | null>,
  selected: Object as PropType<ExternalSessionDetail | null>,
})

const emit = defineEmits<{
  login: [driver: ExternalAgentDriverId]
  retryUsage: [driver: NativeDriver]
  settings: [driver: NativeDriver]
  reconnect: [driver: ExternalAgentDriverId]
}>()

</script>

<template>
  <section v-if="connections.length" class="ea-conn-section" :aria-label="label('本机连接状态')">
    <div v-for="conn in connections" :key="conn.driverId" class="ea-conn-row">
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
        <HarnessUsageIndicator v-if="conn.showUsage !== false && conn.driverId !== 'gugu' && nativeProviders[conn.driverId].usageInterval"
          :wallet="conn.driverId === 'dsh'" @retry="emit('retryUsage', conn.driverId)"
          :state="conn.usageState" :name="conn.displayName"
          :model="selected?.driverId === conn.driverId ? selected.selectedModelId : undefined" />
      </div>
      <div v-else-if="conn.state === 'not_installed' || conn.state === 'incompatible' || conn.state === 'error'" class="ea-conn-actions">
        <small class="ea-conn-meta" :title="label(conn.installHint)">{{ CONNECTION_STATE_LABELS[conn.state] }}</small>
      </div>
      <ActionButton v-else fit variant="secondary" class="ea-connect"
        :title="[CONNECTION_STATE_LABELS[conn.state], label(conn.installHint)].filter(Boolean).join(' · ')"
        :disabled="refreshing || (manual(conn.driverId) && !!loggingIn)"
        @click="manual(conn.driverId) ? emit('login', conn.driverId) : emit('reconnect', conn.driverId)">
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

.ea-conn-name:is(:hover, :focus-visible) {
  background-color: var(--sidebar-item-hover);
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
  padding: var(--space-xs);
  margin: calc(-1 * var(--space-xs));
  border-radius: var(--radius-xs);
  color: var(--content-primary);
  transition: background-color var(--motion-hover-control) var(--motion-ease-standard),
    color var(--motion-hover-control) var(--motion-ease-standard);
  flex: 1 1 0;
  min-width: 0;
}

.ea-conn-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-xs);
  font-weight: 600;
  line-height: 1.5;
  padding-block: 1px;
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

</style>
