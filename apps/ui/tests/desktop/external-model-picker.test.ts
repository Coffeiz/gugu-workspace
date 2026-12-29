// @vitest-environment jsdom
import { createPinia } from 'pinia'
import { projectAccessKey } from '@/api/projects'
import { desktopProjectAccess } from '@desktop/projects/access'
import { mindAccessKey } from '@/services/mindAccess'
import { desktopMindAccess } from '@desktop/mind/access'
import { createApp, h, nextTick, reactive } from 'vue'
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
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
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

it('Codex 使用独立持续模式按钮，退出时恢复普通档位', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const detail = reactive<ExternalSessionDetail>({
    id: 'sample', driverId: 'codex', title: '测试', workspace: 'personal', state: 'idle',
    updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [], pendingInteraction: null,
    selectedModelId: 'astra', effort: 'high',
    models: [
      { id: 'astra', label: 'Astra', efforts: ['low', 'high', 'persistent'] },
      { id: 'standard', label: 'Standard', efforts: ['low', 'high'] },
    ],
  })
  const app = createApp(() => h(ExternalComposer, {
    detail, canConfigure: true, canSend: true, busy: false, draft: '', send: async () => true,
    onModel: (id, effort) => { detail.selectedModelId = id; detail.effort = effort },
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  try {
    app.mount(host)
    host.querySelector('button')!.click()
    await nextTick()
    const toggle = document.querySelector<HTMLButtonElement>('.effort-persistent')!
    const slider = document.querySelector<HTMLInputElement>('input[type=range]')!
    expect(slider.max).toBe('2')
    toggle.click()
    await nextTick()
    expect(detail.effort).toBe('persistent')
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('.chat-composer-label')?.textContent).toBe('Astra')
    const badge = host.querySelector('[title="' + i18n.global.t('profileByokUi.persistentMode') + '"]')
    expect(badge?.textContent).toBe(i18n.global.t('profileByokUi.persistent'))
    expect(document.querySelector('.effort-heading strong')?.textContent).toBe(i18n.global.t('profileByokUi.persistent'))
    expect(slider.value).toBe('2')
    expect(document.querySelector('.effort-labels [aria-pressed=true]')).toBeNull()
    toggle.click()
    await nextTick()
    expect(detail.effort).toBe('high')
    expect(host.querySelector('button')!.textContent).not.toContain(i18n.global.t('profileByokUi.persistent'))
    expect(document.querySelector('.effort-labels [aria-pressed=true]')).not.toBeNull()
    toggle.click()
    await nextTick()
    document.querySelectorAll<HTMLButtonElement>('.effort-labels button')[2]!.click()
    await nextTick()
    expect(detail.effort).toBe('high')
    const scale = slider.parentElement!
    const track = scale.querySelector<HTMLElement>('.effort-track')!
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 20))
    scale.setPointerCapture = vi.fn()
    const pointer = (target: Element, type: string, clientX: number) =>
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX }))
    // 轨道与标签高亮同一档，悬停不提交，也不改变当前选中值。
    const labels = document.querySelectorAll<HTMLButtonElement>('.effort-labels button')
    const ticks = track.querySelectorAll('i')
    pointer(scale, 'pointermove', 90)
    await nextTick()
    expect(track.querySelector('i.hovered')).toBe(ticks[1])
    expect(labels[1]!.classList.contains('hovered')).toBe(true)
    expect(labels[2]!.getAttribute('aria-pressed')).toBe('true')
    expect(detail.effort).toBe('high')
    pointer(scale, 'pointerleave', 90)
    await nextTick()
    expect(track.querySelector('.hovered')).toBeNull()
    pointer(labels[0]!, 'pointerenter', 0)
    await nextTick()
    expect(track.querySelector('i.hovered')).toBe(ticks[0])
    pointer(labels[0]!, 'pointerleave', 0)
    pointer(scale, 'pointerdown', 150)
    pointer(scale, 'pointermove', 450)
    pointer(scale, 'pointerup', 450)
    await nextTick()
    expect(detail.effort).toBe('high')
    toggle.click()
    await nextTick()
    pointer(scale, 'pointerdown', 300)
    pointer(scale, 'pointerup', 150)
    await nextTick()
    expect(detail.effort).toBe('low')
    detail.selectedModelId = 'standard'
    await nextTick()
    expect(document.querySelector('.effort-persistent')).toBeNull()
  } finally {
    app.unmount()
    host.remove()
  }
})
