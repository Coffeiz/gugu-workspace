// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, KeepAlive, nextTick } from 'vue'
import ProfileToolPermissionsPane from '@/components/common/profile/ProfileToolPermissionsPane.vue'
import { desktopProfileKey } from '@/components/common/profile/desktopProfile'
import { localPreferencesAccessKey, type LocalPreferencesAccess } from '@/services/localPreferencesAccess'
import { createDesktopCapabilityAccess } from '@desktop/account/capabilityAccess'
import { i18n } from '@/i18n'

vi.mock('@/stores/preferences', () => ({ usePreferencesStore: () => ({ fetch: vi.fn() }) }))
vi.mock('@/services/api', () => ({ byokApi: {}, preferencesApi: {} }))

let app: ReturnType<typeof createApp>
const bridge = vi.hoisted(() => ({ status: vi.fn(), byok: vi.fn() }))
vi.mock('@desktop/bridge/bridge', () => ({ desktopRemoteAccount: { status: bridge.status }, desktopRemoteByok: bridge.byok }))
const account = { origin: 'https://server.example.com', accountId: 'synthetic-account' }
async function mountPane(local: boolean) {
  i18n.global.locale.value = 'zh-CN'
  bridge.status.mockResolvedValue(local ? { state: 'signed-out' } : { state: 'connected', origin: account.origin, user: { id: account.accountId } })
  bridge.byok.mockResolvedValueOnce({ items: [{ capability: 'image_search', provider: 'deepseek', id: 1, enabled: true }] })
  app = createApp(() => h(KeepAlive, () => h(ProfileToolPermissionsPane)))
  app.use(i18n).provide(desktopProfileKey, true)
  app.provide(localPreferencesAccessKey, { capabilities: createDesktopCapabilityAccess } as unknown as LocalPreferencesAccess)
  app.mount(document.body.appendChild(document.createElement('div')))
  await vi.waitFor(() => expect(document.body.textContent).toContain('DeepSeek'))
}
afterEach(() => {
  app.unmount()
  document.body.replaceChildren()
  bridge.byok.mockReset()
})

it.each([true, false])('选择 You.com 后独立保存深度研究，纯本地模式 %s', async local => {
  await mountPane(local)
  expect(document.querySelectorAll('input[type=password]')).toHaveLength(2)
  expect(document.querySelector('[aria-label="图片搜索 API Key"]')).toBeTruthy()
  expect(document.body.textContent).toContain(local ? '未启用' : '服务器默认')
  bridge.byok.mockResolvedValue({ id: 2 })
  const buttonFor = (label: string) => Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === label)!
  document.querySelector<HTMLButtonElement>('button[aria-label="深度研究"]')!.click()
  await vi.waitFor(() => expect(document.body.textContent).toContain('You.com'))
  buttonFor('You.com').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  await nextTick()
  const input = document.querySelector<HTMLInputElement>('[aria-label="深度研究 API Key"]')!
  expect(input.disabled).toBe(false)
  input.value = 'synthetic-key'
  input.dispatchEvent(new Event('input'))
  await nextTick()
  buttonFor('保存').click()
  expect(bridge.byok).toHaveBeenLastCalledWith(local ? 'local-search' : account, expect.objectContaining({
    action: 'create', input: expect.objectContaining({ capability: 'deep_research', provider: 'you', value: 'synthetic-key' }),
  }))
  await vi.waitFor(() => expect(input.value).toBe(''))
})
