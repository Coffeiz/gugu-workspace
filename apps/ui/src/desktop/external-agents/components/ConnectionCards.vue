<script setup lang="ts">
import type { PropType } from 'vue'
import Icon from '@/components/common/icons/Icon.vue'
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

const stateLabels: Record<ExternalAgentConnection['state'], string> = {
  available: '可用',
  needs_login: '待登录',
  not_installed: '未安装',
  incompatible: '不兼容',
  error: '异常',
}
</script>

<template>
  <section class="ea-conn-section" aria-label="本机连接状态">
    <span class="ea-conn-heading">本机连接</span>
    <div v-for="conn in connections" :key="conn.driverId" class="ea-conn-row">
      <span class="ea-conn-dot" :class="`is-${conn.state}`" :title="stateLabels[conn.state]" aria-hidden="true" />
      <span class="ea-conn-info">
        <strong class="ea-conn-name">{{ conn.displayName }}</strong>
        <small class="ea-conn-meta">
          {{ stateLabels[conn.state] }}<template v-if="conn.version"> · v{{ conn.version }}</template>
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
  padding: var(--space-sm) var(--page-content-inset) var(--page-content-inset);
  border-top: 1px solid var(--content-divider);
}

.ea-conn-heading {
  font-size: 11px;
  font-weight: 600;
  color: var(--content-tertiary, var(--content-secondary));
  letter-spacing: 0.03em;
}

.ea-conn-row {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
}

.ea-conn-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: var(--radius-pill);
  background: var(--content-tertiary, var(--content-secondary));
}

.ea-conn-dot.is-available {
  background: var(--status-success);
}

.ea-conn-dot.is-needs_login,
.ea-conn-dot.is-incompatible {
  background: var(--status-warning);
}

.ea-conn-dot.is-error,
.ea-conn-dot.is-not_installed {
  background: var(--status-danger);
}

.ea-conn-info {
  flex: 1;
  display: grid;
  min-width: 0;
}

.ea-conn-name,
.ea-conn-meta {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ea-conn-name {
  font-size: var(--font-size-xs);
  font-weight: 600;
  color: var(--content-primary);
}

.ea-conn-meta {
  font-size: 11px;
  color: var(--content-secondary);
}

.ea-conn-refresh {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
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
