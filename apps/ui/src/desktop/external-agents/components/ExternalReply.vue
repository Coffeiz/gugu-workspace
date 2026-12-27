<script setup lang="ts">
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import { renderChatMd } from '@/components/common/gugu-chat/messages/markdown'
import { useAssistantMarkdown } from '@/components/common/gugu-chat/run/useStreamText'
import type { ExternalMessage } from '../types'

const props = defineProps<{ message: ExternalMessage; hasFollowingMessage: boolean; revealOnArrival?: boolean }>()
const { displayed, presenting, assistantHtml } = useAssistantMarkdown(
  () => ({
    key: props.message.id,
    text: props.message.text,
    streaming: !!props.message.streaming,
    revealOnArrival: props.revealOnArrival,
    hasFollowingMessage: props.hasFollowingMessage,
  }),
  () => renderChatMd(props.message.text),
)
</script>

<template>
  <div class="msg-bubble md-body">
    <MarkdownView :text="displayed" :html="assistantHtml" :stream-motion="presenting" chat render-math />
  </div>
</template>
