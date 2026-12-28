<script setup lang="ts">
import { computed } from 'vue'
import { decorateLocalLinks, localFileLink, type LocalFileLink } from '../utils/localFileLinks'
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
const html = computed(() => decorateLocalLinks(assistantHtml.value))
const emit = defineEmits<{ openFile: [link: LocalFileLink] }>()
function openLink(event: MouseEvent) {
  const anchor = event.target instanceof Element && event.target.closest('a[href]')
  if (!anchor) return
  const link = localFileLink(anchor.getAttribute('href')!)
  if (!link) return
  event.preventDefault()
  event.stopPropagation()
  emit('openFile', link)
}
</script>

<template>
  <div class="msg-bubble md-body" @click="openLink">
    <MarkdownView :text="displayed" :html="html" :stream-motion="presenting" chat render-math />
  </div>
</template>
