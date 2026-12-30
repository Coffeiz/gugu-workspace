<script setup lang="ts">
import { requestDesktopAgentSessions } from '../../shell/agent-session-transport'
import { useI18n } from 'vue-i18n'
import ChatModelPicker from '@/components/common/gugu-chat/composer/ChatModelPicker.vue'
import { groupModelOptions, modelChoices } from '../utils/modelGroups'
import { requestDesktopAgentModel } from '../../account/agent-model-transport'
import { local, label } from '../utils/locale'
import { computed, ref, watch, type PropType } from 'vue'
import BaseModal from '@/components/common/overlays/BaseModal.vue'
import CloseButton from '@/components/common/overlays/CloseButton.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import WorkspaceSelectPopup from '@/components/common/controls/WorkspaceSelectPopup.vue'
import { errorMessage, showAppError } from '@/composables/core/useAppToast'
import { useExternalWorkspaces } from '../composables/useExternalWorkspaces'
import AgentDriverIcon from './AgentDriverIcon.vue'

import type { NativeDriver, ModelChoice, ExternalSessionDetail, CreateExternalSessionInput, ExternalAgentConnection, ExternalAgentDriverId } from '../types'

const { t } = useI18n()
const props = defineProps({
  show: {
    type: Boolean,
    default: false,
  },
  listModels: { type: Function as PropType<(driver: NativeDriver) => Promise<ModelChoice[]>>, required: true },
  create: { type: Function as PropType<(input: CreateExternalSessionInput, model?: string) => Promise<ExternalSessionDetail | null>>, required: true },
  applyModel: { type: Function as PropType<(detail: ExternalSessionDetail, model: string) => Promise<void>>, required: true },
  connections: {
    type: Array as PropType<readonly ExternalAgentConnection[]>,
    required: true,
  },
})

const emit = defineEmits<{
  close: []
}>()

const driverId = ref<ExternalAgentDriverId>('gugu')
const readyDrivers = computed(() => props.connections.filter(item => item.state === 'available' || (item.enabled !== false && item.state === 'unchecked')))
const isExternal = computed(() => driverId.value !== 'gugu')

const {selectedDir,loadingDirs,options,selectedOption,loadDirectories,handleWorkspaceAdded}=useExternalWorkspaces()

watch(() => props.show, open => {
  if (!open) return
  if (!readyDrivers.value.some(item => item.driverId === driverId.value)) {
    driverId.value = readyDrivers.value[0]?.driverId ?? 'gugu'
  }
  void loadDirectories()
}, { immediate: true })

const choices = ref<readonly ModelChoice[]>([])
const model = ref('')
const loadingModels = ref(false)
const busy = ref(false)
const created = ref<ExternalSessionDetail | null>(null)
const failed = ref(false)
const modelGroups = computed(() => groupModelOptions([
  { value: '', label: local('使用默认模型', 'Use default model', '既定のモデルを使用') },
  ...modelChoices(choices.value).map(m => ({ ...m, value: m.id })),
]))
const pickAfterCreate = computed(() => isExternal.value && !choices.value.length && !loadingModels.value)

watch([() => props.show, driverId], async ([open, driver], _, onCleanup) => {
  let stale = false
  onCleanup(() => { stale = true })
  model.value = ''
  created.value = null
  choices.value = []
  failed.value = false
  if (!open) return
  loadingModels.value = true
  try {
    const items = driver === 'gugu'
      ? (await requestDesktopAgentModel({ action: 'chat_list', waitForRefresh: true })).items
        .map(item => ({ id: item.id, label: [item.provider, item.model].filter(Boolean).join(' · ') }))
      : await props.listModels(driver)
    if (!stale) choices.value = items
  } catch {
    if (!stale) failed.value = true
  } finally {
    if (!stale) loadingModels.value = false
  }
}, { immediate: true })

const approval = ref<'confirm' | 'auto'>('confirm')
const readingApproval = ref(false)
let generation = 0
watch([() => props.show, driverId], async ([open, driver]) => {
  const current = ++generation
  readingApproval.value = false
  approval.value = 'confirm'
  if (!open) return
  if (driver !== 'gugu') {
    approval.value = props.connections.find(c => c.driverId === driver)?.lastApproval ?? 'confirm'
    return
  }
  readingApproval.value = true
  try {
    const result = await requestDesktopAgentSessions({ action: 'approval', id: 0, command: { action: 'read' } })
    if (current === generation) approval.value = result.effective_mode
  } catch (error) {
    if (current === generation) showAppError(errorMessage(error))
  } finally {
    if (current === generation) readingApproval.value = false
  }
}, { immediate: true })

const canSubmit = computed(() => !busy.value && !readingApproval.value &&
  readyDrivers.value.some(item => item.driverId === driverId.value)
  && (!isExternal.value || (!loadingDirs.value && options.value.some(item => item.value === selectedDir.value))),
)

function close() {
  if (!busy.value) emit('close')
}

async function submit() {
  if (!canSubmit.value) return
  if (!created.value && !pickAfterCreate.value) {
    // 非「创建后选模型」路径已由 useExternalAgents 的乐观占位与错误重试接管，立即关弹窗避免干等。
    const createPromise = props.create({ driverId: driverId.value, workspace: selectedDir.value, approval: approval.value }, model.value || undefined)
    emit('close')
    try {
      await createPromise
    } catch (error) {
      showAppError(errorMessage(error))
    }
    return
  }
  busy.value = true
  try {
    if (created.value) {
      if (model.value && model.value !== created.value.selectedModelId) await props.applyModel(created.value, model.value)
    } else {
      const detail = await props.create({ driverId: driverId.value, workspace: selectedDir.value, approval: approval.value }, model.value || undefined)
      if (pickAfterCreate.value && detail?.models?.length) {
        created.value = detail
        choices.value = detail.models
        model.value = ''
        failed.value = false
        return
      }
    }
    emit('close')
  } catch (error) {
    showAppError(errorMessage(error))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <BaseModal :show="show" width="420px" background="var(--surface-card-solid)" @close="close">
    <div v-if="show" class="ea-modal card-close-anchor" role="dialog" aria-modal="true" aria-labelledby="ea-new-session-title">
      <h2 id="ea-new-session-title" class="ea-modal-title">{{ label('新建会话') }}</h2>
      <CloseButton card-corner :title="label('关闭')" @click="close" />

      <div class="ea-field">
        <span class="form-field-title">{{ t('navigation.agents') }}</span>
        <div class="ea-driver-row" role="radiogroup" :aria-label="label('选择智能体')">
          <button
            v-for="conn in readyDrivers"
            :key="conn.driverId"
            type="button"
            role="radio"
            class="ea-driver-option"
            :disabled="busy || !!created"
            :class="{ active: driverId === conn.driverId }"
            :aria-checked="driverId === conn.driverId"
            @click="driverId = conn.driverId"
          >
            <AgentDriverIcon :driver-id="conn.driverId" :size="15" />
            <span>{{ conn.displayName }}</span>
          </button>
        </div>
      </div>

      <div v-if="isExternal" class="ea-field">
        <span class="form-field-title">{{ label('工作区') }}</span>
        <WorkspaceSelectPopup
          v-model="selectedDir"
          :options="options"
          :selected-label="selectedOption.label"
          :disabled="loadingDirs || busy || !!created"
          :busy="loadingDirs"
          horizontal-align="start"
          trigger-class="ea-dir-trigger"
          :aria-label="label('选择工作区')"
          @add-workspace="handleWorkspaceAdded"
          @add-error="showAppError(errorMessage($event))"
        />
      </div>

      <div class="ea-field">
        <span class="form-field-title">{{ local('模型', 'Model', 'モデル') }}</span>
        <ChatModelPicker v-model="model" :groups="modelGroups" field :efforts="[]" effort-key="" :effort-index="-1"
          :aria-label="local('选择模型', 'Select model', 'モデルを選択')"
          :disabled="busy || loadingModels || !choices.length"
          :selected-label="loadingModels ? local('正在读取模型…', 'Loading models…', 'モデルを取得中…')
            : pickAfterCreate ? local('创建后选择模型', 'Choose after creation', '作成後にモデルを選択') : ''" />
        <small v-if="failed" class="ea-field-label">
          {{ local('暂时无法获取模型列表', 'Model list unavailable', 'モデル一覧を取得できません') }}
        </small>
      </div>

      <div class="ea-modal-footer">
        <ActionButton v-if="!created" fit variant="secondary" :disabled="busy" @click="close">{{ label('取消') }}</ActionButton>
        <ActionButton fit variant="primary" :disabled="!canSubmit" @click="submit" :aria-busy="busy">
          {{ busy ? local('处理中…', 'Working…', '処理中…') : created ? local('完成', 'Done', '完了') : label('创建') }}
        </ActionButton>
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
  color: var(--content-primary);
}

.ea-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
}

.ea-field-label {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: var(--content-secondary);
}

.ea-driver-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-xs);
}

.ea-driver-row:has(> :nth-child(4)) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.ea-driver-option {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-sm);
  min-width: 0;
  height: 38px;
  padding: 0 var(--space-sm);
  border: 1px solid var(--content-divider);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--content-secondary);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.ea-driver-option:hover:not(.active) {
  background: var(--surface-soft);
  color: var(--content-primary);
}

.ea-driver-option.active {
  border-color: var(--sidebar-item-active-border);
  background: var(--sidebar-item-active);
  color: var(--sidebar-item-active-fg);
  font-weight: var(--font-weight-medium);
}

:deep(.ea-dir-trigger) {
  width: 100%;
  justify-content: space-between;
}

:deep(.ea-dir-trigger > span:first-child) {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.ea-modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-xs);
}
</style>
