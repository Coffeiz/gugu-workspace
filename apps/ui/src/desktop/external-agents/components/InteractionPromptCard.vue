<script setup lang="ts">
import { reactive, ref, type PropType } from 'vue'
import Icon from '@/components/common/icons/Icon.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import GuguChatInteraction from '@/components/common/chat/interactions/GuguChatInteraction.vue'
import { CUSTOM_REPLY_OPTION_ID, type ChatMessage } from '@/components/common/chat/chatTypes'
import { label } from '../utils/locale'
import { driverLabel } from '../utils/labels'
import type { ExternalAgentDriverId, ExternalInteraction } from '../types'

type RespondPayload = { optionId?: string; answer?: string; followUp?: string }

const props = defineProps({
  interaction: {
    type: Object as PropType<ExternalInteraction>,
    required: true,
  },
  driverId: {
    type: String as PropType<ExternalAgentDriverId>,
    required: true,
  },
  respond: {
    type: Function as PropType<(payload: RespondPayload) => Promise<boolean>>,
    required: true,
  },
})

const answer = ref('')

const rawOptions = props.interaction.options ?? []
const choiceOptions = rawOptions.filter(option => option.kind === 'allow_once' && !option.control)
const controlOptions = rawOptions.filter(option => option.control)
// 问卷协议只接受既有选项；自定义答案需先以拒绝项结束提问，再把原文作为下一条消息发送。
const cancelOption = rawOptions.find(option => option.kind === 'deny')

// 提问卡交给原生交互卡渲染，宽度、选项行、箭头与自定义回复和原生会话保持一致。
const synthetic = reactive<ChatMessage>({
  id: 0,
  role: 'interaction',
  text: '',
  time: props.interaction.createdAt || '',
  interaction: {
    promptId: 0,
    kind: 'question',
    title: label(props.interaction.title),
    body: label(props.interaction.description),
    options: choiceOptions.length
      ? [
          ...choiceOptions.map(option => ({ id: option.id, label: label(option.label), token: '' })),
          ...controlOptions.map(option => ({ id: option.id, label: label(option.label), token: '' })),
          ...(cancelOption ? [{ id: CUSTOM_REPLY_OPTION_ID, label: '', token: '' }] : []),
        ]
      : [],
    allowTextInput: Boolean(cancelOption) || !choiceOptions.length,
    customInputActive: false,
    submitting: false,
    resolved: false,
  },
})

async function submit(payload: RespondPayload) {
  const interaction = synthetic.interaction
  if (!interaction || interaction.submitting || interaction.resolved) return
  interaction.submitting = true
  try {
    if (await props.respond(payload)) interaction.resolved = true
  } catch {
    // 响应层已经提示错误，这里只复位提交态以便重试。
  } finally {
    interaction.submitting = false
  }
}

function onSelect(_msg: ChatMessage, option: { id: string }) {
  // 自定义回复行由原生卡本地展开输入框，不作为选项提交。
  if (option.id === CUSTOM_REPLY_OPTION_ID) return
  void submit({ optionId: option.id })
}

function onTextSubmit(_msg: ChatMessage, text: string) {
  const value = text.trim()
  if (!value) return
  void submit(cancelOption ? { optionId: cancelOption.id, followUp: value } : { answer: value })
}

function submitAnswer() {
  const value = answer.value.trim()
  if (!value) return
  void submit({ answer: value })
  answer.value = ''
}
</script>

<template>
  <GuguChatInteraction
    v-if="interaction.kind === 'question'"
    :msg="synthetic"
    answer-mode="inline"
    custom-reply-local
    @select="onSelect"
    @text-submit="onTextSubmit"
  />
  <section v-else class="confirmation-gate-card ea-interaction" role="region" :aria-label="label(interaction.title)">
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

    <div v-if="interaction.options?.length" class="confirmation-gate-actions">
      <ActionButton
        v-for="option in interaction.options"
        :key="option.id"
        fit
        :variant="option.kind === 'deny' ? 'secondary' : 'primary'"
        @click="submit({ optionId: option.id })"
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

<style scoped src="@/components/common/chat/interactions/confirmation-gate.css"></style>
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
