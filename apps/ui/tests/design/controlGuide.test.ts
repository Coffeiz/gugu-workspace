// @vitest-environment jsdom
import { createApp, nextTick, type App } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import ControlGuide from '@/views/Design/components/ControlGuide.vue'
import ThemeSwitcher from '@/views/Design/components/ThemeSwitcher.vue'

let app: App
let host: HTMLElement
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  app.unmount()
  host.remove()
  vi.unstubAllGlobals()
})

it('设计页的模式和配色选择分别通知页面切换', () => {
  const mode = vi.fn()
  const palette = vi.fn()
  app = createApp(ThemeSwitcher, {
    modelValue: 'light', palette: 'neutral', 'onUpdate:modelValue': mode, 'onUpdate:palette': palette,
  }).use(i18n)
  app.mount(host)
  const tabs = host.querySelectorAll<HTMLButtonElement>('[role=tab]')
  expect(tabs).toHaveLength(3)
  expect(tabs[0].getAttribute('aria-selected')).toBe('true')
  tabs[1].click()
  expect(mode).toHaveBeenCalledWith('dark')
  host.querySelector<HTMLButtonElement>('button[aria-pressed=false]')!.click()
  expect(palette).toHaveBeenCalledTimes(1)
  expect(palette).not.toHaveBeenCalledWith('neutral')
})

it('控件示例可以切换选项，取消编辑会恢复刚保存的内容', async () => {
  app = createApp(ControlGuide).use(i18n)
  app.mount(host)
  const choice = host.querySelector<HTMLButtonElement>('button[aria-pressed=false]')!
  choice.click()
  await nextTick()
  expect(choice.getAttribute('aria-pressed')).toBe('true')
  const label = Array.from(host.querySelectorAll('label')).find(el => el.textContent?.trim() === '工作区名称')
  const input = label?.control as HTMLInputElement
  expect(input).toBeInstanceOf(HTMLInputElement)
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(el => el.textContent?.trim() === name)!
  expect(button('保存').disabled).toBe(true)
  input.value = '新名称'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  button('保存').click()
  await nextTick()
  expect(button('保存').disabled).toBe(true)
  button('重置').click()
  await nextTick()
  expect(input.value).not.toBe('新名称')
  button('取消').click()
  await nextTick()
  expect(input.value).toBe('新名称')
})
