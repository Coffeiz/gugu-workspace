<script setup lang="ts">
import { computed } from 'vue'
import { decorateLocalLinks, localFileLink, type LocalFileLink } from '../utils/localFileLinks'
import GuguChatCitations from '@/components/common/chat/messages/GuguChatCitations.vue'
import { useChatObjectNavigation } from '@/components/common/chat/messages/useChatObjectNavigation'
import { useChatActions } from '@/components/common/chat/messages/useChatActions'
import { useRouter } from 'vue-router'
import { showAppNotice } from '@/composables/core/useAppToast'
import { renderChatMd } from '@/components/common/chat/messages/markdown'
import { useAssistantMarkdown } from '@/components/common/chat/run/useStreamText'
import type { ExternalMessage } from '../types'

const props = defineProps<{ message: ExternalMessage; hasFollowingMessage: boolean; revealOnArrival?: boolean }>()
const { displayed, presenting, assistantHtml, streamBlocks } = useAssistantMarkdown(
  () => ({
    key: props.message.id,
    text: props.message.text,
    streaming: !!props.message.streaming,
    revealOnArrival: props.revealOnArrival,
    hasFollowingMessage: props.hasFollowingMessage,
  }),
  () => renderChatMd(props.message.text),
)
const decoratedBlocks = computed(() => streamBlocks.value?.map(decorateLocalLinks))
const html = computed(() => decoratedBlocks.value?.join('') ?? decorateLocalLinks(assistantHtml.value))
const emit = defineEmits<{ openFile: [link: LocalFileLink] }>()
const router = useRouter()
const { openChatObject } = useChatObjectNavigation({}, router, showAppNotice)
const { onChatActionClick } = useChatActions({
  router, onBindPlatform: () => {}, onOpenObject: openChatObject,
  onOpenSkill: skill => { void router.push({ path: '/skills', query: { skill } }) },
})
function openLink(event: MouseEvent) {
  const anchor = event.target instanceof Element && event.target.closest('a[href]')
  if (!anchor) return void onChatActionClick(event)
  const link = localFileLink(anchor.getAttribute('href')!)
  if (!link) return void onChatActionClick(event)
  event.preventDefault()
  event.stopPropagation()
  emit('openFile', link)
}
</script>

<template>
  <GuguChatCitations :text="displayed" :html="html" :stream-blocks="decoratedBlocks" :presenting="presenting" @body-click="openLink" />
</template>
