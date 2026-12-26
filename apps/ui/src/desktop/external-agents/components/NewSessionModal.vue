<script setup lang="ts">
import { computed, ref, watch, type PropType } from 'vue'
import BaseModal from '@/components/common/overlays/BaseModal.vue'
import CloseButton from '@/components/common/overlays/CloseButton.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import AgentDriverIcon from './AgentDriverIcon.vue'
import { DEMO_WORKSPACES } from '../mockService'
import type { CreateExternalSessionInput, ExternalAgentConnection, ExternalAgentDriverId } from '../types'

const props = defineProps({
  show: {
    type: Boolean,
    default: false,
  },
  connections: {
    type: Array as PropType<readonly ExternalAgentConnection[]>,
    required: true,
  },
})

const emit = defineEmits<{
  close: []
  create: [input: CreateExternalSessionInput]
}>()

const driverId = ref<ExternalAgentDriverId>('codex')
const workspace = ref<string>(DEMO_WORKSPACES[0])
const title = ref('')
const initialPrompt = ref('')
const consent = ref(false)

const readyDrivers = computed(() => props.connections.filter(item => item.state === 'available'))

watch(() => props.show, open => {
  if (!open) return
  if (!readyDrivers.value.some(item => item.driverId === driverId.value)) {
    driverId.value = readyDrivers.value[0]?.driverId ?? 'codex'
  }
  consent.value = false
  title.value = ''
  initialPrompt.value = ''
})

const canSubmit = computed(() =>
  readyDrivers.value.some(item => item.driverId === driverId.value)
  && workspace.value.trim().length > 0
  && consent.value,
)

function submit() {
  if (!canSubmit.value) return
  emit('create', {
    driverId: driverId.value,
    workspace: workspace.value.trim(),
    title: title.value.trim() || undefined,
    initialPrompt: initialPrompt.value.trim() || undefined,
  })
}
</script>

<template>
  <BaseModal :show="show" width="480px" background="var(--surface-card-solid)" @close="emit('close')">
    <div v-if="show" class="ea-modal card-close-anchor" role="dialog" aria-modal="true" aria-labelledby="ea-new-session-title">
      <h2 id="ea-new-session-title" class="ea-modal-title">新建外部智能体任务</h2>
      <CloseButton card-corner title="关闭" @click="emit('close')" />

      <div class="ea-field">
        <span class="ea-field-label">智能体</span>
        <div class="ea-driver-options" role="radiogroup" aria-label="选择外部智能体">
          <button
            v-for="conn in readyDrivers"
            :key="conn.driverId"
            type="button"
            role="radio"
            class="ea-driver-option"
            :class="{ active: driverId === conn.driverId }"
            :aria-checked="driverId === conn.driverId"
            @click="driverId = conn.driverId"
          >
            <div class="ea-driver-option-head">
              <AgentDriverIcon :driver-id="conn.driverId" :size="15" />
              <strong>{{ conn.displayName }}</strong>
            </div>
            <span>{{ conn.cliCommand }}</span>
          </button>
        </div>
      </div>

      <div class="ea-field">
        <span class="ea-field-label">工作目录</span>
        <input
          v-model="workspace"
          type="text"
          class="form-input"
          aria-label="工作目录路径"
          placeholder="例如：~/Projects/demo-app"
        />
        <div class="ea-preset-row">
          <button
            v-for="preset in DEMO_WORKSPACES"
            :key="preset"
            type="button"
            class="ea-preset-chip"
            @click="workspace = preset"
          >
            {{ preset }}
          </button>
        </div>
      </div>

      <div class="ea-field">
        <span class="ea-field-label">会话标题（可选）</span>
        <input
          v-model="title"
          type="text"
          class="form-input"
          aria-label="会话标题"
          placeholder="例如：修复列表筛选分页边界"
        />
      </div>

      <div class="ea-field">
        <span class="ea-field-label">首条指令（可选）</span>
        <textarea
          v-model="initialPrompt"
          rows="2"
          class="form-input control-resizable"
          aria-label="首条指令"
          placeholder="留空可先建立会话再输入"
        />
      </div>

      <label class="ea-consent">
        <input v-model="consent" type="checkbox" />
        <span>我确认仅将此目录作为工作区，默认不向外部智能体发送咕咕历史、记忆或凭据。</span>
      </label>

      <div class="ea-modal-footer">
        <ActionButton fit variant="secondary" @click="emit('close')">取消</ActionButton>
        <ActionButton fit variant="primary" :disabled="!canSubmit" @click="submit">创建会话</ActionButton>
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

.ea-driver-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-xs);
}

.ea-driver-option {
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

.ea-driver-option span {
  font-size: 11px;
  color: var(--content-secondary);
}

.ea-driver-option-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ea-driver-option.active {
  border-color: var(--primary);
  background: var(--action-soft);
}

.ea-preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ea-preset-chip {
  padding: 2px 8px;
  border: 1px solid var(--content-divider);
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--content-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.ea-preset-chip:hover {
  background: var(--action-soft);
  color: var(--text-primary);
}

.ea-consent {
  display: flex;
  align-items: flex-start;
  gap: var(--space-xs);
  font-size: var(--font-size-xs);
  line-height: 1.5;
  color: var(--content-secondary);
  cursor: pointer;
}

.ea-modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-xs);
}
</style>
