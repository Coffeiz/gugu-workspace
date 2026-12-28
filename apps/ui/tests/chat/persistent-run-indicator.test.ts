// @vitest-environment jsdom
import { createApp, h, nextTick, reactive } from 'vue'
import { expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import PersistentRunIndicator from '@/components/common/gugu-chat/common/PersistentRunIndicator.vue'
import type { PersistentTiming } from '@/components/common/gugu-chat/composables/usePersistentTimer'

it('初始等待、计时来源切换、分钟进位、到期与续期遵循同一时钟', async () => {
  vi.useFakeTimers()
  const start = Date.now()
  const host = document.createElement('div')
  const props = reactive<PersistentTiming>({ until: null })
  const app = createApp(() => h(PersistentRunIndicator, { ...props })).use(i18n)
  const time = () => host.querySelector('[role="timer"]')?.textContent
  try {
    app.mount(host)
    expect(time()).toBe('--:--')
    expect(host.querySelector('[role="timer"]')?.getAttribute('aria-label')).toContain(i18n.global.t('chat.persistentStarting'))
    props.startedAt = start - 1234
    await nextTick()
    expect(time()).toContain('00:00:01')
    props.until = start + 60001
    await nextTick()
    expect(host.textContent?.trim()).toBe('00:02')
    expect(host.querySelector('[title]')?.getAttribute('title')).toContain(i18n.global.t('chat.persistentRemaining'))
    await vi.advanceTimersByTimeAsync(1)
    expect(time()).toBe('00:01')
    await vi.advanceTimersByTimeAsync(60000)
    expect(time()).toBe('00:00')
    expect(host.querySelector('[role="timer"]')?.getAttribute('aria-label')).toContain(i18n.global.t('chat.goalPausedShort'))
    expect(vi.getTimerCount()).toBe(0)
    props.until = Date.now() + 86400000
    await nextTick()
    expect(time()).toBe('24:00')
    expect(host.querySelector('[role="timer"]')?.getAttribute('aria-label')).not.toContain(i18n.global.t('chat.goalPausedShort'))
    expect(vi.getTimerCount()).toBe(1)
  } finally {
    app.unmount()
    vi.useRealTimers()
  }
})

it('窗口恢复按实际时间校准，隐藏和卸载期间停止刷新', async () => {
  vi.useFakeTimers()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const host = document.createElement('div')
  const app = createApp(PersistentRunIndicator, { startedAt: Date.now() }).use(i18n)
  try {
    app.mount(host)
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)
    vi.setSystemTime(Date.now() + 3723000)
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(host.querySelector('[role="timer"]')?.getAttribute('aria-label')).toContain('01:02:03')
    expect(vi.getTimerCount()).toBe(1)
  } finally {
    app.unmount()
    document.dispatchEvent(new Event('visibilitychange'))
    const count = vi.getTimerCount()
    hidden.mockRestore()
    vi.useRealTimers()
    expect(count).toBe(0)
  }
})
