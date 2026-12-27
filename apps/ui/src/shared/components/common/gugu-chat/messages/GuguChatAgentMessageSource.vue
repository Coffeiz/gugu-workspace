<template>
  <!-- 咕咕消息的来源链接：只做「跳回原会话」的入口，视觉上属于标题行的一小段，
       不再是气泡内的卡片。 -->
  <component :is="open ? 'button' : 'span'" :type="open ? 'button' : undefined" class="agent-message-source"
    @click.stop="open?.()">
    <span class="source-title" :title="source.from_session_title">{{ source.from_session_title }}</span>
    <span class="source-id">#{{ source.from_session_id }}</span>
    <RiArrowRightUpLine v-if="open" size="12px" aria-hidden="true" />
  </component>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue'
import { RiArrowRightUpLine } from '@remixicon/vue'
import { useUiStore } from '@/stores/ui'
import type { ChatMessage } from '../chatTypes'

const props = defineProps<{ source: NonNullable<ChatMessage['agentMessage']> }>()
const ui = useUiStore()
const sessionLink = inject<(id: number) => (() => void) | undefined>('agentSessionLink')
const open = computed(() => {
  const { from_session_id: id, from_message_id: message } = props.source
  if (id > 2147483647 || (sessionLink && !message)) return sessionLink?.(id)
  return () => ui.requestChatNavigation(id, message)
})
</script>

<style scoped>
.agent-message-source {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--font-size-xs);
}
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
