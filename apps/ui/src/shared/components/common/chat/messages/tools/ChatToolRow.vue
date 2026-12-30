<template>
  <component :is="expanded === undefined ? 'div' : 'button'" class="tool-event-head"
    :type="expanded === undefined ? undefined : 'button'" :aria-expanded="expanded" :aria-busy="busy || undefined"
    @click="expanded !== undefined && $emit('toggle')">
    <span class="tool-event-state" :class="`is-${noMatches ? 'success' : status}`"
      :title="compactStatus ? statusText : undefined" aria-hidden="true">
      <Icon :name="iconName" :size="14" />
    </span>
    <span class="tool-event-label" :title="label">{{ label }}</span>
    <span class="tool-event-meta" :class="{ 'is-error': statusError, 'is-visually-hidden': compactStatus }"
      aria-live="polite">{{ statusText }}</span>
    <span v-if="duration" class="tool-event-duration">{{ duration }}</span>
    <FlipChevron v-if="expanded !== undefined" :open="expanded" :size="10"
      :transition="'transform var(--motion-hover-card) var(--motion-ease-emphasis)'" aria-hidden="true" />
  </component>
</template>

<script setup lang="ts">
import { computed, type PropType } from 'vue'
import { useI18n } from 'vue-i18n'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import Icon from '@/components/common/icons/Icon.vue'
import { formatToolDuration, toolActivityIcon, toolActivityLabel, toolHasNoMatches, toolStatusKeys, type ToolActivityRow } from './toolActivity'

const props = defineProps({
  tool: { type: Object as PropType<ToolActivityRow>, required: true },
  expanded: { type: Boolean, default: undefined },
  subagentNames: Object as PropType<ReadonlyMap<string, string>>,
  statusText: String,
  statusError: Boolean,
  busy: Boolean,
  elapsedMs: Number,
})
defineEmits<{ toggle: [] }>()
const { t, te } = useI18n()
const status = computed(() => props.tool.toolStatus ?? 'running')
const iconName = computed(() => toolActivityIcon(props.tool))
const label = computed(() => toolActivityLabel(props.tool, t, te, props.subagentNames))
const noMatches = computed(() => toolHasNoMatches(props.tool))
const statusText = computed(() => props.statusText
  ?? (noMatches.value ? t('toolNames.shell_no_matches') : t(`chatUi.${toolStatusKeys[status.value] ?? toolStatusKeys.unknown}`)))
const compactStatus = computed(() => (status.value === 'success' || status.value === 'error') && !noMatches.value && !props.statusText)
const duration = computed(() => formatToolDuration(props.elapsedMs ?? props.tool.toolDurationMs))
</script>

<style scoped>
.tool-event-head {
  /* 让绝对定位的隐藏状态文本随工具行一起裁剪，避免收起时撑大会话滚动范围。 */
  position: relative;
  display: flex; align-items: center; gap: var(--space-xs);
  box-sizing: border-box; inline-size: fit-content; max-inline-size: 100%;
  min-block-size: var(--gugu-chat-tool-capsule-min-height); border: 0; padding: var(--space-xs) 10px;
  background: transparent; color: inherit; font: inherit; line-height: var(--line-height-ui); text-align: start;
}
.tool-event-head:focus-visible { outline: 2px solid var(--border-focus); outline-offset: -2px; }
.tool-event-state, .tool-event-duration, .tool-event-head :deep(.flip-chevron) { flex: none; }
.tool-event-label, .tool-event-meta { min-inline-size: 0; }
.tool-event-state {
  display: grid; place-items: center;
  width: 16px; height: 16px; color: var(--content-tertiary);
}
.tool-event-state.is-running { color: var(--content-primary); animation: tool-icon-pulse 1100ms var(--motion-ease-standard) infinite; }
.tool-event-state.is-success { color: var(--content-secondary); }
.tool-event-state.is-error { color: var(--status-danger); }
.tool-event-state.is-waiting, .tool-event-state.is-skipped { color: var(--status-warning); }
@keyframes tool-icon-pulse { 0%, 100% { opacity: 0.45; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .tool-event-state.is-running { animation: none; } }
.tool-event-label { color: var(--content-secondary); font-size: var(--font-size-sm); overflow-wrap: anywhere; transition: color var(--motion-hover-control) var(--motion-ease-standard); }
.tool-event-head:hover .tool-event-label,
.tool-event-head:focus-visible .tool-event-label { color: var(--content-primary); }
.tool-event-meta { color: var(--content-secondary); font-size: var(--font-size-xs); overflow-wrap: anywhere; }
.tool-event-meta.is-error { color: var(--status-danger); }
.tool-event-meta.is-visually-hidden {
  position: absolute; inline-size: 1px; block-size: 1px;
  overflow: hidden; clip-path: inset(50%); white-space: nowrap;
}
.tool-event-duration { color: var(--content-tertiary); font-size: var(--font-size-xs); white-space: nowrap; }
.tool-event-head:is(button) { cursor: pointer; }
</style>
