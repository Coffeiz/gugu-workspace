<template>
  <SelectPopup
    ref="selectPopup"
    class="provider-select"
    :model-value="modelValue"
    :selected-label="selectedLabel"
    :placeholder="placeholder"
    :aria-label="ariaLabel"
    :disabled="disabled"
    trigger-class="provider-trigger"
    :popup-class="popupClass ? `provider-popup ${popupClass}` : 'provider-popup'"
  >
    <template #options="{ close }">
      <div v-for="provider in providers" :key="provider.key" class="provider-option-group">
        <button
          type="button"
          class="popup-menu-item provider-option"
          :class="{ active: provider.key === activeProvider, expanded: provider.key === expandedProvider }"
          @mousedown.prevent="selectProvider(provider, $event, close)"
        >
          <span>{{ provider.label }}</span>
          <FlipChevron v-if="provider.children?.length" :open="provider.key === expandedProvider" :size="10" />
        </button>
      </div>
      <PopupMenu :show="Boolean(expandedProvider && childAnchor)" :anchor="childAnchor" :popup-class="popupClass ? `provider-child-popup ${popupClass}` : 'provider-child-popup'">
      <button
        v-for="child in expandedChildren"
        :key="child.key"
        type="button"
        class="popup-menu-item provider-child"
        :class="{ active: expandedProviderOption && valueFor(expandedProviderOption, child) === modelValue }"
        @mousedown.prevent="selectExpandedChild(child)"
      >{{ child.label }}</button>
      </PopupMenu>
    </template>
  </SelectPopup>
</template>

<script setup lang="ts">
import { computed, ref, type PropType } from 'vue'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import PopupMenu from '@/components/common/overlays/PopupMenu.vue'
import SelectPopup from '@/components/common/controls/SelectPopup.vue'
import { useI18n } from 'vue-i18n'

interface ChildOption { key: string; label: string }
interface ProviderOption { key: string; label: string; children?: ChildOption[] }

const props = defineProps({
  modelValue: { type: String, default: '' },
  providers: { type: Array as PropType<ProviderOption[]>, default: () => [] },
  placeholder: { type: String, default: '' },
  ariaLabel: { type: String, default: '' },
  popupClass: { type: String, default: '' },
  disabled: Boolean,
})
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const { t } = useI18n()
const selectPopup = ref<InstanceType<typeof SelectPopup> | null>(null)
const expandedProvider = ref('')
const childAnchor = ref<HTMLElement | null>(null)

const activeProvider = computed(() => props.modelValue.split('|', 1)[0])
const selectedLabel = computed(() => {
  const [providerKey, childKey] = props.modelValue.split('|')
  const provider = props.providers.find(item => item.key === providerKey)
  if (!provider) return props.placeholder || t('adminRuntimeUi.selectProvider')
  const child = provider.children?.find(item => item.key === childKey)
  return child ? `${provider.label} · ${child.label}` : provider.label
})
const expandedChildren = computed(() => props.providers.find(item => item.key === expandedProvider.value)?.children || [])
const expandedProviderOption = computed(() => props.providers.find(item => item.key === expandedProvider.value) || null)

function valueFor(provider: ProviderOption, child: ChildOption) {
  return `${provider.key}|${child.key}`
}

function selectExpandedChild(child: ChildOption) {
  const provider = expandedProviderOption.value
  if (provider) selectChild(provider, child)
}

function selectProvider(provider: ProviderOption, event: MouseEvent, close: () => void) {
  if (provider.children?.length) {
    childAnchor.value = event.currentTarget as HTMLElement
    expandedProvider.value = expandedProvider.value === provider.key ? '' : provider.key
    if (!expandedProvider.value) childAnchor.value = null
    return
  }
  emit('update:modelValue', provider.key)
  close()
  expandedProvider.value = ''
  childAnchor.value = null
}

function selectChild(provider: ProviderOption, child: ChildOption) {
  emit('update:modelValue', valueFor(provider, child))
  selectPopup.value?.close()
  expandedProvider.value = ''
  childAnchor.value = null
}
</script>

<style scoped>
:global(.provider-child-popup .provider-child + .provider-child) { margin-block-start: var(--option-gap); }
.provider-select { position:relative; display:inline-block; min-width:220px; }
:global(.provider-popup) { min-width:220px; max-height:260px; overflow:auto; }
:global(.provider-popup .provider-option-group + .provider-option-group) { margin-block-start:var(--option-gap); }
:global(.provider-popup .provider-option), :global(.provider-child-popup .provider-child) { justify-content:space-between; }
:global(.provider-child-popup) { min-width:150px; }
:global(.provider-popup .provider-option.expanded) { background:var(--popup-item-bg-hover); }
:global(.provider-popup .provider-option.active) { color:var(--popup-item-fg-active); }
:global(.provider-child-popup .provider-child.active) { background:var(--popup-item-bg-active); color:var(--popup-item-fg-active); }
</style>
