// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import ExternalComposer from '@desktop/external-agents/components/ExternalComposer.vue'
import type { ExternalSessionDetail } from '@desktop/external-agents/types'

vi.mock('@/components/common/gugu-chat/composer/GuguChatComposer.vue', () => ({
  default: { template: '<slot name="models" />' },
}))

it.each([false, true])('DSH 按来源切换同名模型，运行状态 %s', async busy => {
  const host = document.createElement('div')
  document.body.append(host)
  const change = vi.fn()
  const detail: ExternalSessionDetail = {
    id: 'sample', driverId: 'dsh', title: '测试', workspace: 'personal', state: 'idle',
    updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [], pendingInteraction: null,
    selectedModelId: 'api', effort: 'high',
    models: ['api', 'account'].map(id => ({
      id, group: id, name: 'Flash', label: id + ' · Flash', efforts: ['off', 'high'],
    })),
  }
  const app = createApp(() => h(ExternalComposer, {
    detail, canConfigure: true, canSend: !busy, busy, draft: '', send: async () => true, onModel: change,
  })).use(i18n)
  try {
    app.mount(host)
    const trigger = host.querySelector('button')!
    expect(trigger.textContent?.trim()).toBe('api · Flash')
    trigger.click()
    await nextTick()
    expect([...document.querySelectorAll('.chat-model-group-title')].map(e => e.textContent)).toEqual(['api', 'account'])
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.chat-composer-option')]
    expect(buttons.map(b => b.textContent?.trim())).toEqual(['Flash', 'Flash'])
    expect(document.querySelector<HTMLInputElement>('input[type=range]')?.value).toBe('1')
    buttons[1]!.click()
    expect(change).toHaveBeenCalledWith('account')
  } finally {
    app.unmount()
    host.remove()
  }
})
