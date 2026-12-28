<script setup lang="ts">
import { useStory, time } from './agentFixtures'
import GuguChat from '@/components/common/gugu-chat/GuguChat.vue'
import {
  chatApprovalAccess,
  provideDemoChat,
  chatGreeting,
  chatImAccess,
  chatStartup,
  chatSessionAccess,
  chatUiLabels,
} from '../fixtures/chatFixtures'

const { agents, phase, channel, request, ack, summary } = useStory()
const createdAt = new Date(time).toISOString()
const readHistory = async () => ({
  session: { workspaceName: 'coffee-fest' },
  messages: [{ id: 1, role: 'user', content: request, createdAt }],
  timelineEvents: [
    { kind: 'assistant', eventId: 'ack', messageId: 2, text: ack, createdAt, timelineOrder: 2 },
    ...agents.slice(1, 3).map((a, i) => ({
      kind: 'tool',
      eventId: a.id,
      toolName: 'session_send',
      toolCallId: a.id,
      createdAt,
      timelineOrder: 3 + i,
      toolStatus: 'success',
      toolDurationMs: 480,
      toolInput: { message: a.task, session_id: i + 2 },
      sessionSendReceipt: { target_session_id: i + 2, message_id: 1 },
    })),
    ...(phase.value >= 4
      ? [{ kind: 'assistant', eventId: 'summary', messageId: 5, text: summary, createdAt, timelineOrder: 5 }]
      : []),
  ],
  pagination: { hasMore: false },
})
const access = {
  ...chatSessionAccess,
  readHistory,
  listSessions: async () => [
    {
      id: 1,
      title: agents[0]!.title,
      source: channel,
      workspaceName: 'coffee-fest',
      createdAt,
      updatedAt: createdAt,
    },
  ],
  run: { ...chatSessionAccess.run, readHistory },
}
provideDemoChat('MiniMax-M3.1-Flash')
</script>
<template>
  <GuguChat
    v-bind="chatStartup"
    :approval-access="chatApprovalAccess"
    :session-access="access"
    :im-access="chatImAccess"
    :greeting-access="chatGreeting"
    :read-ui-labels="chatUiLabels"
  />
</template>
