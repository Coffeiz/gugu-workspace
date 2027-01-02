<template>
  <SegmentedControl
    ref="controlRef"
    class="segment-tabs"
    :class="{ stretch, compact: size === 'compact' }"
    :active-index="activeIndex"
    role="tablist"
    :aria-label="ariaLabel"
  >
    <button
      v-for="tab in tabs"
      :key="tab.key"
      type="button"
      class="segment-tab"
      :class="{ active: modelValue === tab.key, 'is-icon-only': iconOnly }"
      role="tab"
      :aria-selected="modelValue === tab.key"
      :aria-label="iconOnly ? tab.label : undefined"
      :title="iconOnly ? tab.label : undefined"
      @click="emit('update:modelValue', tab.key)"
    >
      <Icon v-if="tab.icon" :name="tab.icon" :size="14" /><span v-if="!iconOnly">{{ tab.label }}</span>
    </button>
  </SegmentedControl>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Icon from '../icons/Icon.vue'
import SegmentedControl from './SegmentedControl.vue'

interface TabItem { key: string; label: string; icon?: string }

const props = withDefaults(defineProps<{
  tabs: TabItem[]
  modelValue: string
  ariaLabel?: string
  stretch?: boolean
  iconOnly?: boolean
  size?: 'default' | 'compact'
}>(), { ariaLabel: '页面分类', size: 'default' })

const emit = defineEmits<{ (event: 'update:modelValue', value: string): void }>()
const controlRef = ref<InstanceType<typeof SegmentedControl> | null>(null)
const activeIndex = computed(() => Math.max(0, props.tabs.findIndex(tab => tab.key === props.modelValue)))
watch(() => props.tabs.map(tab => `${tab.key}:${tab.label}`).join('|'), () => nextTick(() => controlRef.value?.measure()))
</script>

<style scoped>
.segment-tabs {
  gap: var(--option-gap);
  padding: var(--space-xs);
  border: 1px solid var(--border-default);
  border-radius: var(--radius-sm);
  background: var(--segmented-track-bg);
  width: fit-content;
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
  --pill-bg: var(--segmented-pill-bg);
  --pill-shadow: var(--segmented-pill-shadow);
}
:global(html[data-family='mono']) .segment-tabs { --pill-shadow: inset 0 0 0 1px var(--border-subtle); }
.segment-tabs.stretch { width: 100%; box-sizing: border-box; }
.segment-tabs.stretch .segment-tab { flex: 1 0 0; min-width: max-content; }
.segment-tabs::-webkit-scrollbar { display: none; }
.segment-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-xs);
  flex: 0 0 auto;
  min-height: var(--control-height-sm);
  padding: 0 var(--space-md);
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--control-fg);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
  cursor: pointer;
  transition: color var(--motion-hover-control) var(--motion-ease-standard);
}
.segment-tab:hover:not(.active) { color: var(--content-primary); }
.segment-tab.active { color: var(--content-primary); }
.segment-tabs.compact {
  height: var(--segment-compact-height, var(--control-height-sm));
  box-sizing: border-box;
  padding: 2px;
  border-radius: var(--radius-xs);
}
.segment-tabs.compact .segment-tab {
  min-height: 0;
  height: 100%;
  border-radius: var(--radius-compact);
}
.segment-tabs.compact .segment-tab.is-icon-only { aspect-ratio: 1; padding: 0; }
</style>
