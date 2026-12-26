<script setup lang="ts">
import type { PropType } from 'vue'
import Icon from '@/components/common/icons/Icon.vue'
import AgentDriverIcon from './AgentDriverIcon.vue'
import { CONNECTION_STATE_LABELS } from '../utils/labels'
import type { ExternalAgentConnection, ExternalAgentDriverId } from '../types'

defineProps({
  connections: {
    type: Array as PropType<readonly ExternalAgentConnection[]>,
    required: true,
  },
  probingDriver: {
    type: String as PropType<ExternalAgentDriverId | null>,
    default: null,
  },
})

const emit = defineEmits<{
  probe: [driverId: ExternalAgentDriverId]
}>()
</script>

<template>
  <section class="ea-conn-section" aria-label="本机连接状态">
    <div v-for="conn in connections" :key="conn.driverId" class="ea-conn-row">
      <span class="ea-conn-icon-wrap" :class="`is-${conn.state}`">
        <AgentDriverIcon :driver-id="conn.driverId" :size="13" />
      </span>
      <span class="ea-conn-info">
        <strong class="ea-conn-name">{{ conn.displayName }}</strong>
        <small class="ea-conn-meta">
          <span class="ea-conn-dot" :class="`is-${conn.state}`" aria-hidden="true" />
          {{ CONNECTION_STATE_LABELS[conn.state] }}<template v-if="conn.version"> · v{{ conn.version }}</template>
        </small>
      </span>
      <button
        type="button"
        class="ea-conn-refresh"
        :disabled="probingDriver === conn.driverId"
        :title="`重新检测 ${conn.displayName}`"
        :aria-label="`重新检测 ${conn.displayName}`"
        @click="emit('probe', conn.driverId)"
      >
        <Icon :name="probingDriver === conn.driverId ? 'status.loading' : 'action.refresh'" size="xs" />
      </button>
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
  gap: 8px;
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

.ea-conn-info {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.ea-conn-name {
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
  background: var(--content-tertiary, var(--content-secondary));
}

.ea-conn-dot.is-available { background: var(--status-success); }
.ea-conn-dot.is-needs_login,
.ea-conn-dot.is-incompatible { background: var(--status-warning); }
.ea-conn-dot.is-error,
.ea-conn-dot.is-not_installed { background: var(--status-danger); }

.ea-conn-refresh {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--content-secondary);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.ea-conn-refresh:hover:not(:disabled) {
  background: var(--sidebar-item-hover);
  color: var(--content-primary);
}

.ea-conn-refresh:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
