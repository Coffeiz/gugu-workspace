<script setup lang="ts">
import { ref, type PropType } from 'vue'
import Icon from '@/components/common/icons/Icon.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import { DRIVER_LABELS } from '../utils/labels'
import type { ExternalAgentDriverId, ExternalInteraction } from '../types'

defineProps({
  interaction: {
    type: Object as PropType<ExternalInteraction>,
    required: true,
  },
  driverId: {
    type: String as PropType<ExternalAgentDriverId>,
    required: true,
  },
})

const emit = defineEmits<{
  respond: [payload: { optionId?: string; answer?: string }]
}>()

const answer = ref('')

function submitAnswer() {
  const value = answer.value.trim()
  if (!value) return
  emit('respond', { answer: value })
  answer.value = ''
}
</script>

<template>
  <section class="ea-interaction" role="region" :aria-label="interaction.title">
    <div class="ea-interaction-head">
      <Icon
        :name="interaction.kind === 'permission' ? 'status.warning' : 'status.info'"
        size="sm"
      />
      <strong class="ea-interaction-title">{{ interaction.title }}</strong>
      <span class="ea-interaction-source">
        {{ DRIVER_LABELS[driverId] }}
      </span>
      <span v-if="interaction.risk" class="ea-interaction-risk" :class="`is-${interaction.risk}`">
        {{ interaction.risk === 'high' ? '高风险' : interaction.risk === 'medium' ? '中风险' : '低风险' }}
      </span>
    </div>

    <p class="ea-interaction-desc">{{ interaction.description }}</p>

    <code v-if="interaction.target" class="ea-interaction-target">
      {{ interaction.target }}
    </code>

    <div v-if="interaction.kind === 'permission' && interaction.options?.length" class="ea-interaction-actions">
      <ActionButton
        v-for="option in interaction.options"
        :key="option.id"
        fit
        :variant="option.kind === 'deny' ? 'secondary' : 'primary'"
        @click="emit('respond', { optionId: option.id })"
      >
        {{ option.label }}
      </ActionButton>
    </div>

    <div v-else class="ea-interaction-form">
      <input
        v-model="answer"
        type="text"
        class="form-input ea-interaction-input"
        :aria-label="interaction.title"
        :placeholder="interaction.placeholder || '输入你的回答'"
        @keydown.enter.prevent="submitAnswer"
      />
      <ActionButton fit variant="primary" :disabled="!answer.trim()" @click="submitAnswer">
        提交回答
      </ActionButton>
    </div>
  </section>
</template>

<style scoped>
.ea-interaction {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  box-sizing: border-box;
  inline-size: fit-content;
  min-inline-size: min(100%, 320px);
  max-inline-size: var(--chat-assistant-bubble-max-width, 88%);
  padding: 14px;
  border: 1px solid var(--action-outline);
  border-radius: var(--card-radius, var(--radius-md));
  background: var(--surface-card-solid);
  color: var(--content-primary);
  box-shadow: inset 0 1px 0 var(--highlight-soft), var(--elevation-card);
}

.ea-interaction-head {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
  color: var(--content-secondary);
}

.ea-interaction-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-sm);
  color: var(--text-primary);
}

.ea-interaction-source,
.ea-interaction-risk {
  flex: none;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  font-size: 11px;
  background: var(--surface-soft);
  color: var(--content-secondary);
}

.ea-interaction-risk.is-high {
  background: var(--status-danger-bg);
  color: var(--status-danger);
}

.ea-interaction-desc {
  margin: 0;
  font-size: var(--font-size-xs);
  line-height: 1.5;
  color: var(--content-secondary);
}

.ea-interaction-target {
  display: block;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--content-divider);
  background: var(--control-bg);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--font-size-xs);
  color: var(--text-primary);
  overflow-x: auto;
}

.ea-interaction-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  padding-top: 2px;
}

.ea-interaction-form {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  padding-top: 2px;
}

.ea-interaction-input {
  flex: 1;
  min-width: 0;
}
</style>
