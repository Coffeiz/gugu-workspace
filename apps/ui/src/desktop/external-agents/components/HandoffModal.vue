<script setup lang="ts">
import { computed, ref, watch, type PropType } from 'vue'
import BaseModal from '@/components/common/overlays/BaseModal.vue'
import CloseButton from '@/components/common/overlays/CloseButton.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import type { ExternalMessage, ExternalSessionSummary } from '../types'

const props = defineProps({
  show: {
    type: Boolean,
    default: false,
  },
  sourceMessage: {
    type: Object as PropType<ExternalMessage | null>,
    default: null,
  },
  targets: {
    type: Array as PropType<readonly ExternalSessionSummary[]>,
    required: true,
  },
})

const emit = defineEmits<{
  close: []
  confirm: [payload: { targetSessionId: string; excerpt: string }]
}>()

const targetSessionId = ref('')
const excerpt = ref('')

watch(() => props.show, open => {
  if (!open) return
  targetSessionId.value = props.targets[0]?.id ?? ''
  excerpt.value = props.sourceMessage?.text ?? ''
})

const canSubmit = computed(() => Boolean(targetSessionId.value && excerpt.value.trim()))

function submit() {
  if (!canSubmit.value) return
  emit('confirm', { targetSessionId: targetSessionId.value, excerpt: excerpt.value.trim() })
}
</script>

<template>
  <BaseModal :show="show" width="520px" background="var(--surface-card-solid)" @close="emit('close')">
    <div v-if="show" class="ea-modal card-close-anchor" role="dialog" aria-modal="true" aria-labelledby="ea-handoff-title">
      <h2 id="ea-handoff-title" class="ea-modal-title">交给另一智能体</h2>
      <CloseButton card-corner title="关闭" @click="emit('close')" />

      <div class="ea-field">
        <span class="ea-field-label">目标会话</span>
        <div class="ea-target-list" role="radiogroup" aria-label="选择目标会话">
          <button
            v-for="target in targets"
            :key="target.id"
            type="button"
            role="radio"
            class="ea-target-item"
            :class="{ active: targetSessionId === target.id }"
            :aria-checked="targetSessionId === target.id"
            @click="targetSessionId = target.id"
          >
            <strong>{{ target.title }}</strong>
            <span>{{ target.driverId === 'codex' ? 'Codex' : 'Antigravity' }} · {{ target.workspace }}</span>
          </button>
        </div>
      </div>

      <div class="ea-field">
        <span class="ea-field-label">确认发送的摘录内容</span>
        <textarea
          v-model="excerpt"
          rows="5"
          class="form-input control-resizable"
          aria-label="确认发送的摘录内容"
          placeholder="仅发送你确认的摘录内容"
        />
      </div>

      <p class="ea-hint">
        取消不会投递；仅发送以上文本摘录，来源链接仅保存在本机。
      </p>

      <div class="ea-modal-footer">
        <ActionButton fit variant="secondary" @click="emit('close')">取消</ActionButton>
        <ActionButton fit variant="primary" :disabled="!canSubmit" @click="submit">确认发送</ActionButton>
      </div>
    </div>
  </BaseModal>
</template>

<style scoped>
.ea-modal {
  --card-actions-inset: var(--card-close-inset);
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  padding: var(--space-lg);
}

.ea-modal-title {
  margin: 0;
  font-size: var(--font-size-lg);
  color: var(--text-primary);
}

.ea-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ea-field-label {
  font-size: var(--font-size-xs);
  font-weight: 600;
  color: var(--content-secondary);
}

.ea-target-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 160px;
  overflow-y: auto;
}

.ea-target-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-xs) var(--space-sm);
  border: 1px solid var(--content-divider);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.ea-target-item span {
  font-size: 11px;
  color: var(--content-secondary);
}

.ea-target-item.active {
  border-color: var(--primary);
  background: var(--action-soft);
}

.ea-hint {
  margin: 0;
  font-size: var(--font-size-xs);
  color: var(--content-secondary);
}

.ea-modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-xs);
}
</style>
