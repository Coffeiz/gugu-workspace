<script setup lang="ts">
import { computed, ref, type PropType } from 'vue'
import { useI18n } from 'vue-i18n'
import { PERSONAL_WORKSPACE_ID } from '@gugu/agent/commands/menu'
import WorkspaceSelectPopup from '@/components/common/controls/WorkspaceSelectPopup.vue'
import { errorMessage, showAppError } from '@/composables/core/useAppToast'
import type { ChatWorkspaceAccess } from '../chatTypes'

const props = defineProps({
  sessionId: { type: Number, required: true },
  name: { type: String, required: true },
  access: { type: Object as PropType<ChatWorkspaceAccess>, required: true },
  disabled: Boolean,
})
const emit = defineEmits<{ change: [id: number, name: string | null] }>()
const { t } = useI18n()
const rows = ref<Awaited<ReturnType<ChatWorkspaceAccess['list']>>>([])
const loading = ref(false)
const saving = ref(false)

const options = computed(() => [
  { value: PERSONAL_WORKSPACE_ID, label: t('filesUi.personalFiles'), icon: 'user.default' },
  ...rows.value.map(row => ({ value: String(row.id), label: row.name, icon: 'file.folder-chart' })),
])

const selectedOption = computed(() => options.value.find(option => option.label === props.name))

async function refresh() {
  if (loading.value) return
  loading.value = true
  try { rows.value = await props.access.list(props.sessionId) }
  catch (error) { showAppError(errorMessage(error)) }
  finally { loading.value = false }
}

async function select(value: string) {
  if (saving.value || props.disabled) return
  const id = props.sessionId
  const row = rows.value.find(item => String(item.id) === value)
  if (!row && value !== PERSONAL_WORKSPACE_ID) return
  saving.value = true
  try {
    await props.access.select(id, row?.id ?? PERSONAL_WORKSPACE_ID)
    emit('change', id, row?.name ?? null)
  } catch (error) { showAppError(errorMessage(error)) }
  finally { saving.value = false }
}

async function handleWorkspaceAdded(picked: string) {
  if (saving.value || props.disabled) return
  saving.value = true
  try {
    rows.value = await props.access.list(props.sessionId)
    const added = rows.value.find(item => String(item.id) === picked)
    if (added) {
      await props.access.select(props.sessionId, added.id)
      emit('change', props.sessionId, added.name)
    }
  } catch (error) { showAppError(errorMessage(error)) }
  finally { saving.value = false }
}
</script>

<template>
  <WorkspaceSelectPopup
    class="chat-workspace-picker"
    :options="options"
    :selected-label="name"
    :model-value="selectedOption?.value ?? ''"
    :aria-label="`${t('projectWorkspaceUi.select')} · ${name}`"
    :disabled="disabled || saving"
    :busy="loading || saving"
    :show-chevron="false"
    auto-flip
    horizontal-align="center"
    @open="refresh"
    @update:model-value="select"
    @add-workspace="handleWorkspaceAdded"
    @add-error="showAppError(errorMessage($event))"
  />
</template>

<style scoped src="./workspace-picker.css"></style>
