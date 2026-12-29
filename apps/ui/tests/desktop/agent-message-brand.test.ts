// @vitest-environment jsdom
import antigravityIcon from '@lobehub/icons-static-svg/icons/antigravity.svg?url'
import workbuddyIcon from '@lobehub/icons-static-svg/icons/workbuddy.svg?url'
import deepseekIcon from '@lobehub/icons-static-svg/icons/deepseek.svg?url'
import codexIcon from '@lobehub/icons-static-svg/icons/codex.svg?url'
import { createApp } from 'vue'
import { expect, it, vi } from 'vitest'
import { agentMessageSource } from '@gugu/agent/sessions/message-projection'
import { desktopAgentBrand } from '@desktop/external-agents/agentBrand'
import GuguChatMessageRow from '@/components/common/gugu-chat/messages/GuguChatMessageRow.vue'
import { chatAgentBrandKey } from '@/components/common/gugu-chat/messages/chatPresentationAccess'

vi.mock('vue-i18n', async original => ({
  ...await original<typeof import('vue-i18n')>(),
  useI18n: () => ({ t: (key: string) => key }),
}))

it.each([
  ['Antigravity', 'Antigravity', antigravityIcon],
  ['codex', 'Codex', codexIcon],
  ['dsh', 'DeepSeek Harness', deepseekIcon],
  ['WorkBuddy', 'WorkBuddy', workbuddyIcon],
  ['qq', 'chatUi.agentMessage', ''],
])('跨会话消息显示来源 %s 的品牌并保留会话跳转', (source, label, logo) => {
  const id = logo ? 2147483650 : 42
  const agentMessage = agentMessageSource({
    type: 'agent-message', from_session_id: id, from_session_title: '测试来源',
    from_source: source, ...(source === 'dsh' && { from_agent: source }),
  })
  const host = document.createElement('div')
  const app = createApp(GuguChatMessageRow, {
    msg: { id: 1, role: 'user', text: '测试回报', time: '', agentMessage },
    sessionId: 1, isGroupSession: true, interactionAnswerMode: 'inline',
    copiedId: null, voicePlayingId: null, voiceBars: [],
  })
  const open = vi.fn()
  app.provide('agentSessionLink', (target: number) => target === id ? open : undefined)
  app.provide(chatAgentBrandKey, desktopAgentBrand)
  app.mount(host)
  try {
    expect(host.textContent).toContain(label)
    const icon = host.querySelector<HTMLElement>('.ea-driver-icon')
    if (logo) expect(icon?.style.maskImage).toContain(logo)
    else expect(icon).toBeNull()
    host.querySelector<HTMLButtonElement>('button.agent-message-source')?.click()
    expect(open).toHaveBeenCalledOnce()
  } finally { app.unmount() }
})
