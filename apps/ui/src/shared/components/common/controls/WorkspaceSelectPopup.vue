<script setup lang="ts">
import { computed, inject, ref, type PropType } from 'vue'
import SelectPopup from '@/components/common/controls/SelectPopup.vue'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import Icon from '@/components/common/icons/Icon.vue'
import { addWorkspaceDirectoryKey } from '@/views/Terminals/localPtyAccess'

export interface WorkspaceSelectOption {
  value: string
  label: string
  icon?: string
}

export interface WorkspaceSelectGroup {
  key: string
  title?: string
  items: WorkspaceSelectOption[]
}

const props = defineProps({
  modelValue: { type: String, default: '' },
  options: { type: Array as PropType<WorkspaceSelectOption[]>, default: () => [] },
  groups: { type: Array as PropType<WorkspaceSelectGroup[]>, default: () => [] },
  selectedLabel: { type: String, default: '' },
  readOnlyReason: { type: String, default: '' },
  placeholder: { type: String, default: '请选择工作区' },
  disabled: { type: Boolean, default: false },
  busy: { type: Boolean, default: false },
  triggerClass: { type: String, default: '' },
  popupClass: { type: String, default: '' },
  autoFlip: { type: Boolean, default: false },
  preferredPlacement: { type: String as PropType<'top' | 'bottom'>, default: undefined },
  horizontalAlign: { type: String as PropType<'start' | 'center'>, default: 'start' },
  showChevron: { type: Boolean, default: true },
  addLabel: { type: String, default: '添加工作区' },
  ariaLabel: { type: String, default: '' },
  ariaLabelledby: { type: String, default: '' },
  onBeforeAdd: { type: Function as PropType<() => void>, default: undefined },
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  open: []
  'add-workspace': [id: string]
  'add-error': [error: unknown]
}>()

const addWorkspaceDirectory = inject(addWorkspaceDirectoryKey, null)
const canAddWorkspace = computed(() => Boolean(addWorkspaceDirectory))
const adding = ref(false)

function defaultIcon(value: string) {
  if (value === 'personal') return 'user.default'
  if (value.startsWith('project:')) return 'navigation.projects'
  return 'file.folder-chart'
}

const resolvedGroups = computed<WorkspaceSelectGroup[]>(() => {
  if (props.groups.length) return props.groups
  if (!props.options.length) return []
  const [first, ...rest] = props.options
  if (first && rest.length && first.value === 'personal') {
    return [
      { key: 'personal', items: [first] },
      { key: 'workspaces', items: rest },
    ]
  }
  return [{ key: 'all', items: props.options }]
})

const flatOptions = computed(() => resolvedGroups.value.flatMap(group => group.items))

const selectedOption = computed(() => {
  if (props.modelValue) {
    const byValue = flatOptions.value.find(item => item.value === props.modelValue)
    if (byValue) return byValue
  }
  if (props.selectedLabel) {
    return flatOptions.value.find(item => item.label === props.selectedLabel)
  }
  return undefined
})

const selectedIcon = computed(() => {
  if (selectedOption.value?.icon) return selectedOption.value.icon
  if (props.modelValue) return defaultIcon(props.modelValue)
  return 'file.folder-chart'
})

async function handleAdd(close: () => void) {
  if (props.disabled || props.busy || adding.value || !addWorkspaceDirectory) return
  props.onBeforeAdd?.()
  close()
  adding.value = true
  try {
    const picked = await addWorkspaceDirectory()
    if (picked) emit('add-workspace', picked)
  } catch (error) {
    emit('add-error', error)
  } finally {
    adding.value = false
  }
}
</script>

<template>
  <SelectPopup
    class="workspace-select-popup"
    :options="flatOptions"
    :model-value="modelValue || selectedOption?.value || ''"
    :selected-label="selectedLabel || selectedOption?.label || placeholder"
    :disabled="disabled || adding"
    :trigger-class="triggerClass"
    :popup-class="popupClass"
    :auto-flip="autoFlip"
    :preferred-placement="preferredPlacement"
    :horizontal-align="horizontalAlign"
    :aria-label="ariaLabel"
    :aria-labelledby="ariaLabelledby"
    @click="emit('open')"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <template #trigger="{ label, open }">
      <span class="workspace-select-trigger-main">
        <Icon :name="selectedIcon" size="sm" tone="inherit" />
        <span class="workspace-select-label">{{ label }}</span>
      </span>
      <FlipChevron v-if="showChevron" :open="open" :size="11" class="select-popup-chevron" />
    </template>
    <template #options="{ select, close }">
      <div v-if="readOnlyReason" class="workspace-select-notice">
        <Icon name="status.info" size="sm" tone="inherit" />
        <span>{{ readOnlyReason }}</span>
      </div>
      <template v-for="(group, groupIndex) in readOnlyReason ? [] : resolvedGroups" :key="group.key">
        <div v-if="groupIndex > 0" class="popup-menu-sep" role="separator" />
        <div v-if="group.title" class="workspace-select-heading" role="heading" aria-level="3">{{ group.title }}</div>
        <button
          v-for="option in group.items"
          :key="option.value"
          type="button"
          class="popup-menu-item workspace-select-option"
          :class="{ active: (modelValue || selectedOption?.value) === option.value }"
          :disabled="busy || adding"
          @mousedown.stop.prevent
          @click="select(option.value)"
        >
          <Icon :name="option.icon ?? defaultIcon(option.value)" size="sm" tone="inherit" />
          <span class="workspace-select-option-label">{{ option.label }}</span>
        </button>
      </template>
      <template v-if="canAddWorkspace && !readOnlyReason">
        <div class="popup-menu-sep" role="separator" />
        <button
          type="button"
          class="popup-menu-item workspace-select-option"
          :disabled="busy || adding"
          @mousedown.stop.prevent="void handleAdd(close)"
        >
          <Icon name="action.add" size="sm" tone="inherit" />
          <span class="workspace-select-option-label">{{ addLabel }}</span>
        </button>
      </template>
    </template>
  </SelectPopup>
</template>

<style scoped>
.workspace-select-notice {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: var(--space-xs);
  max-width: 22em;
  padding: var(--space-xs) var(--space-sm);
  color: var(--popup-item-fg-muted);
  font-size: var(--font-size-sm);
  line-height: 1.5;
  text-wrap: pretty;
  white-space: normal;
  overflow-wrap: anywhere;
}

.workspace-select-notice > :first-child {
  margin-block-start: calc((1lh - 1em) / 2);
}

.workspace-select-trigger-main {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
  flex: 1 1 auto;
}

.workspace-select-label,
.workspace-select-option-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.45;
}

.workspace-select-heading {
  padding: var(--space-xs) var(--space-sm);
  color: var(--popup-item-fg-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}

.workspace-select-option {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
}
</style>
