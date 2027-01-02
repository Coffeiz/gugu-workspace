<template>
  <div class="agent-message-head">
    <slot name="icon" :size="iconSize" />
    <span v-if="label" class="agent-name">{{ label }}</span>
    <component :is="open ? 'button' : 'span'" :type="open ? 'button' : undefined" class="agent-message-source"
      @click.stop="open?.()">
      <span v-if="title" class="source-title" :title="sourceTooltip">{{ title }}</span>
      <span v-else class="source-id">#{{ source.from_session_id }}</span>
      <RiArrowRightUpLine v-if="open" :size="iconSize + 'px'" aria-hidden="true" />
    </component>
  </div>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { RiArrowRightUpLine } from '@remixicon/vue'
import { chatSubagentLinkKey, useSessionLink } from './chatPresentationAccess'
import type { ChatMessage } from '../chatTypes'

const iconSize = 14
const { t } = useI18n()
const props = defineProps<{ label?: string; source: NonNullable<ChatMessage['agentMessage']> }>()
const subagentLink = inject(chatSubagentLinkKey, undefined)
const subagentId = computed(() => props.source.from_subagent_id)
const title = computed(() => {
  if (subagentId.value) return subagentLink?.resolveName(subagentId.value) || t('chatUi.subagent')
  return props.source.from_session_title?.trim() || ''
})
const sourceTooltip = computed(() => `${title.value} (#${props.source.from_session_id})`)
const sessionLink = useSessionLink()
const open = computed(() => {
  if (subagentId.value) return subagentLink ? () => { subagentLink.open(subagentId.value!) } : undefined
  return sessionLink(props.source.from_session_id, props.source.from_message_id ?? null)
})
</script>

<style scoped>
.agent-message-head {
  display: flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  margin-block-end: var(--space-1);
  gap: var(--space-1);
  color: var(--content-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-ui);
}
.agent-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 0 0 auto;
  max-width: 55%;
}
.agent-message-source {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  border: 0;
  padding: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: var(--font-size-xs);
}
.agent-message-source > svg { flex: none; }
button.agent-message-source { cursor: pointer; }
.source-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.source-id { flex: none; font-variant-numeric: tabular-nums; }
button.agent-message-source:is(:hover, :focus-visible) { color: var(--content-primary); }
button.agent-message-source:is(:hover, :focus-visible) .source-title { text-decoration: underline; }
</style>
