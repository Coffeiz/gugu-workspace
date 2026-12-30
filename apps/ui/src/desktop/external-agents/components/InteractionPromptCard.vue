<script setup lang="ts">
import { label } from '../utils/locale'
import { ref, type PropType } from 'vue'
import Icon from '@/components/common/icons/Icon.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import { driverLabel } from '../utils/labels'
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
  <section class="confirmation-gate-card ea-interaction" role="region" :aria-label="label(interaction.title)">
    <div class="confirmation-gate-title">
      <span class="confirmation-gate-icon" aria-hidden="true">
        <Icon :name="interaction.kind === 'permission' ? 'status.warning' : 'status.info'" :size="15" />
      </span>
      <strong class="ea-interaction-title">{{ label(interaction.title) }}</strong>
      <span class="ea-interaction-source">{{ driverLabel(driverId) }}</span>
      <span v-if="interaction.risk" class="ea-interaction-risk" :class="`is-${interaction.risk}`">
        {{ interaction.risk === 'high' ? label('高风险') : interaction.risk === 'medium' ? label('中风险') : label('低风险') }}
      </span>
    </div>

    <p class="confirmation-gate-body">{{ label(interaction.description) }}</p>

    <code v-if="interaction.target" class="confirmation-gate-command">
      {{ interaction.target }}
    </code>

    <div v-if="interaction.kind === 'permission' && interaction.options?.length" class="confirmation-gate-actions">
      <ActionButton
        v-for="option in interaction.options"
        :key="option.id"
        fit
        :variant="option.kind === 'deny' ? 'secondary' : 'primary'"
        @click="emit('respond', { optionId: option.id })"
      >
        {{ label(option.label) }}
      </ActionButton>
    </div>

    <div v-else class="ea-interaction-form">
      <input
        v-model="answer"
        type="text"
        class="form-input ea-interaction-input"
        :aria-label="label(interaction.title)"
        :placeholder="interaction.placeholder || label('输入你的回答')"
        @keydown.enter.prevent="submitAnswer"
      />
      <ActionButton fit variant="primary" :disabled="!answer.trim()" @click="submitAnswer">
        {{ label('提交回答') }}
      </ActionButton>
    </div>
  </section>
</template>

<style scoped src="@/components/common/gugu-chat/interactions/confirmation-gate.css"></style>
<style scoped>
.ea-interaction-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ea-interaction-source,
.ea-interaction-risk {
  flex: none;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  background: var(--surface-soft);
  color: var(--content-secondary);
}

.ea-interaction-risk.is-high {
  background: var(--status-danger-bg);
  color: var(--status-danger);
}

.ea-interaction-form {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--content-divider);
}

.ea-interaction-input {
  flex: 1;
  min-width: 0;
}
</style>
