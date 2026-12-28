<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { provideMailInboxStatus } from '@/views/Mail/useMailInboxStatus'
import { runtime } from '@/interaction/runtime'
import { provideRuntime } from '@/interaction/runtime/vue'
import GuguChat from '@/components/common/gugu-chat/GuguChat.vue'
import {
  chatApprovalAccess, provideDemoChat, chatGreeting, chatImAccess, chatStartup, chatSessionAccess, chatUiLabels,
} from '../fixtures/chatFixtures'

provideMailInboxStatus()
provideRuntime(runtime)
provideDemoChat()

const root = ref<HTMLElement | null>(null)
const chat = ref<InstanceType<typeof GuguChat> | null>(null)

// 只读展示：拦截输入、发送、附件和语音，保留会话切换、查看工具卡与展开模型菜单。
const READONLY_SELECTOR = '.chat-input-editor, .send-btn, .att-btn, .chat-composer-tools__group:not(.chat-composer-tools__end)'
const BLOCKED_EVENTS = ['keydown', 'beforeinput', 'paste', 'click', 'pointerdown', 'mousedown', 'drop'] as const

function blockUserInput(event: Event) {
  if (!event.isTrusted) return
  const target = event.target
  if (!(target instanceof Element) || !target.closest(READONLY_SELECTOR)) return
  event.preventDefault()
  event.stopPropagation()
}

onMounted(async () => {
  const el = root.value
  if (el) {
    for (const type of BLOCKED_EVENTS) el.addEventListener(type, blockUserInput, true)
  }
  await nextTick()
  await chat.value?.openFromFab({ session: 1, text: '', references: [], expanded: true })
})

onBeforeUnmount(() => {
  const el = root.value
  if (!el) return
  for (const type of BLOCKED_EVENTS) el.removeEventListener(type, blockUserInput, true)
})
</script>

<template>
  <div ref="root" class="chat-window-app">
    <GuguChat v-bind="chatStartup" ref="chat" :session-access="chatSessionAccess" :approval-access="chatApprovalAccess" :im-access="chatImAccess"
      :greeting-access="chatGreeting" :read-ui-labels="chatUiLabels" />
  </div>
</template>

<style scoped>
.chat-window-app {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--desktop-l0-surface);
}
/* 将上游聊天窗铺满预览容器，仅隐藏浮动按钮。 */
.chat-window-app :deep(.chat-fab) { display: none !important; }
.chat-window-app :deep(.chat-window) {
  position: absolute !important;
  inset: 0 !important;
  width: 100% !important;
  height: 100% !important;
  max-width: none !important;
  max-height: none !important;
  border: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  transform: none !important;
}
</style>
