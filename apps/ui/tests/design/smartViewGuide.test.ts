// @vitest-environment jsdom
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import SmartViewGuide from '@/views/Design/components/SmartViewGuide.vue'

it('智能视图切换示例后展示对应源码，返回预览保留表单联动结果', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const host = document.body.appendChild(document.createElement('div'))
  const app = createApp(SmartViewGuide).use(createPinia()).use(i18n)
  try {
    app.mount(host)
    await nextTick()
    const click = async (label: string) => {
      Array.from(host.querySelectorAll('button')).find(el => el.textContent?.trim() === label)!.click()
      await nextTick()
    }
    expect(host.querySelectorAll('progress')).toHaveLength(3)
    await click('卡片')
    await vi.waitFor(() => expect(host.textContent).toContain('品牌视觉升级'))
    await click('表单')
    const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!
    slider.value = '2500'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
    await click('查看源码')
    expect(host.querySelector('pre')?.textContent).toContain('bind: ratio(cost, budget)')
    await click('返回预览')
    expect(host.textContent).toContain('50%')
    expect(host.querySelector('progress')?.value).toBe(1)
  } finally {
    app.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
