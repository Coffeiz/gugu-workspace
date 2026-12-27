<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ThinkingOption } from '@/utils/llmThinkingOptions'
import SelectPopup from '../../controls/SelectPopup.vue'
import ChatEffortSlider from './ChatEffortSlider.vue'

export type ModelOption = { value: string; label: string; name?: string; ordinal?: string; free?: boolean }
const props = defineProps<{
  groups: { key: string; title: string; options: ModelOption[] }[]
  field?: boolean
  selectedLabel?: string
  disabled: boolean
  efforts: ThinkingOption[]
  effortKey: string
}>()
const modelChoice = defineModel<string>({ required: true })
const effortIndex = defineModel<number>('effortIndex', { required: true })
const { t } = useI18n()
const modelOptions = computed(() => props.groups.flatMap(group => group.options))
const modelPopup = ref<InstanceType<typeof SelectPopup> | null>(null)
const modelCursor = ref<number | null>(null)
const highlightedModel = computed(() => modelCursor.value === null
  ? modelChoice.value : modelOptions.value[modelCursor.value]?.value)
function onModelKeydown(event: KeyboardEvent) {
  if (!modelPopup.value?.open || !modelOptions.value.length) return
  if (event.key === 'Escape') {
    event.preventDefault()
    modelCursor.value = null
    modelPopup.value.close()
    return
  }
  const options = modelOptions.value
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const current = modelCursor.value ?? options.findIndex(option => option.value === modelChoice.value)
    modelCursor.value = (current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
  } else if (event.key === 'Enter' && modelCursor.value !== null) {
    event.preventDefault()
    const option = options[modelCursor.value]
    modelCursor.value = null
    if (option) modelChoice.value = option.value
    modelPopup.value.close()
  }
}

defineExpose({
  show() { modelCursor.value = null; modelPopup.value?.show() },
  close() { modelCursor.value = null; modelPopup.value?.close() },
})
</script>

<template>
  <SelectPopup ref="modelPopup" class="chat-model-picker" v-model="modelChoice"
    :options="modelOptions" :disabled="disabled" :preferred-placement="field ? undefined : 'top'"
    :selected-label="selectedLabel" :auto-flip="field" :horizontal-align="field ? 'start' : 'center'"
    :placeholder="t('chatComposer.model')" :aria-label="t('chatComposer.model')"
    @click="modelCursor = null" @keydown="onModelKeydown">
    <template v-if="!field" #trigger="{ label }">
      <slot name="trigger" :label="label">
        <span class="chat-composer-label" :title="label">{{ label }}</span>
      </slot>
    </template>
    <template #options="{ select }">
      <template v-for="(group, index) in groups" :key="group.key">
        <div v-if="group.title" class="chat-model-section chat-model-group-title" :class="{ 'chat-model-group-title--divided': index > 0 }">{{ group.title }}</div>
        <button v-for="model in group.options" :key="model.value" type="button" class="popup-menu-item chat-composer-option"
          :class="{ active: highlightedModel === model.value }" @click="select(model.value)">
          <span>{{ model.name ?? model.label }}{{ model.ordinal ? ' · ' + model.ordinal : '' }}</span>
          <span v-if="model.free" class="chat-model-free-tag">{{ t('chatComposer.freeModel') }}</span>
        </button>
      </template>
      <ChatEffortSlider v-if="efforts.length > 1 && effortIndex >= 0" :key="effortKey"
        v-model="effortIndex" :efforts="efforts" />
    </template>
  </SelectPopup>
</template>

<style scoped src="../../controls/model-menu.css"></style>
<style scoped>

.chat-model-free-tag {
  margin-inline-start: auto;
  flex: none;
  padding: 1px 6px;
  border-radius: var(--radius-xs);
  background: var(--action-soft);
  color: var(--content-secondary);
  font-size: var(--font-size-xs);
}
</style>
