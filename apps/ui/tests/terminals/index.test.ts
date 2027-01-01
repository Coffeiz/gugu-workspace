import { installEnterDirective } from '@/directives/enter'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref } from 'vue'
import Terminals from '@/views/Terminals/index.vue'

const api = vi.hoisted(() => ({ list: vi.fn(), rename: vi.fn(), delete: vi.fn(), reopen: vi.fn(), terminate: vi.fn().mockResolvedValue({ status: 'terminated' }), events: vi.fn() }))
vi.mock('@/composables/core/useAppToast', () => ({ showAppError: vi.fn() }))
vi.mock('@/services/api', () => ({ terminalsApi: api }))
vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key, locale: ref('zh-CN') }) }))
vi.mock('@/stores/live', () => ({ useLiveStore: () => ({ resourceEvent: null }) }))
vi.mock('@/composables/core/useConfirmDialog', () => ({ confirmDialog: vi.fn() }))
vi.mock('@/views/Terminals/components/InteractivePtyTerminal.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({
    props: { terminalId: String, paused: Boolean },
    setup: props => () => h('div', { 'data-pty': props.terminalId, 'data-paused': String(props.paused) }),
  }) }
})
vi.mock('@/components/common/icons/Icon.vue', () => ({ default: { render: () => null } }))

let cleanup: (() => void) | undefined
beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }) })
afterEach(() => { cleanup?.(); vi.unstubAllGlobals(); vi.clearAllMocks() })

it('事件流持续连接时列表加载仍结束并展示终端', async () => {
  api.list.mockResolvedValue({ enabled: true, ptyEnabled: true, items: [{
    id: 'test-terminal', name: '测试终端', source: 'agent', mode: 'agent-events',
    status: 'running', outputChars: 0,
  }] })
  api.events.mockImplementation((_id, _cursor, signal: AbortSignal) => new Promise<void>(resolve => {
    signal.addEventListener('abort', () => resolve(), { once: true })
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(Terminals)
  cleanup = () => { app.unmount(); host.remove() }
  installEnterDirective(app)
  app.mount(host)
  expect(host.querySelector('[role="status"]')).not.toBeNull()
  await nextTick()
  await nextTick()
  expect(api.events).toHaveBeenCalledOnce()
  expect(host.querySelector('.terminals-page')).not.toBeNull()
  expect(host.textContent).toContain('terminals.waitingOutput')
  expect(host.querySelector('.terminal-item')?.textContent).toContain('测试终端')
})

it('桌面终端只列进行中项目，取消后不改目录，确认后恢复绑定并在项目完成后移除', async () => {
  const { projectAccessKey } = await import('@/api/projects')
  const { localDirectoriesKey, localPtyAccessKey } = await import('@/views/Terminals/localPtyAccess')
  const { confirmDialog } = await import('@/composables/core/useConfirmDialog')
  const board = [{ id: 1, name: '进行中甲', status: 'active' }, { id: 2, name: '待开始乙', status: 'pending' }]
  const host = document.createElement('div')
  document.body.append(host)
  const storage = 'gugu.terminals.v1.synthetic'
  function mount() {
    const app = createApp(Terminals, { desktop: true })
    app.provide(projectAccessKey, { list: async () => board } as unknown as import('@/api/projects').ProjectAccess)
    app.provide(localDirectoriesKey, async () => ({ scope: 'synthetic', workspaces: [{ id: 'desktop:test', name: '开发目录' }] }))
    app.provide(localPtyAccessKey, vi.fn())
    installEnterDirective(app)
    app.mount(host)
    cleanup = () => { app.unmount(); host.remove(); localStorage.removeItem(storage) }
    return app
  }
  const app = mount()
  const trigger = () => host.querySelector<HTMLButtonElement>('.terminal-directory button')!
  await vi.waitFor(() => expect(trigger()).toBeTruthy())
  for (const confirm of [false, true]) {
    vi.mocked(confirmDialog).mockResolvedValueOnce(confirm)
    trigger().click()
    await nextTick()
    const rows = [...document.querySelectorAll<HTMLButtonElement>('.popup-menu-item')]
    expect([...document.querySelectorAll('[role="heading"]')].map(h => h.textContent))
      .toEqual(['terminalUi.activeProjects', 'terminalUi.workspaces'])
    expect(rows.map(r => r.textContent?.trim())).toEqual(['filesUi.personalFiles', '进行中甲', '开发目录'])
    rows[1]!.click()
    await nextTick()
    await nextTick()
    expect(trigger().textContent).toContain(confirm ? '进行中甲' : 'filesUi.personalFiles')
    await vi.waitFor(() => expect(document.querySelector('.popup-menu-item')).toBeNull())
  }
  const title = host.querySelector<HTMLElement>('.terminal-heading .is-header')!
  title.click()
  await nextTick()
  title.textContent = '  本地开发  '
  title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  await nextTick()
  expect(api.rename).not.toHaveBeenCalled()
  app.unmount()
  const second = mount()
  await vi.waitFor(() => expect(trigger()?.textContent).toContain('进行中甲'))
  expect(host.querySelector('.terminal-heading .is-header')?.textContent).toBe('本地开发')
  second.unmount()
  board[0]!.status = 'done'
  mount()
  await vi.waitFor(() => expect(trigger()?.textContent).toContain('filesUi.personalFiles'))
  expect(localStorage.getItem(storage)).not.toContain('project:1')
})

it('侧栏改名、启停和删除不切换当前终端，连续点击只提交一次', async () => {
  const { confirmDialog } = await import('@/composables/core/useConfirmDialog')
  api.list.mockResolvedValue({ enabled: true, ptyEnabled: true, items: ['甲', '乙'].map(id => ({
    id, name: id, source: 'user', mode: 'interactive-pty', status: 'running', outputChars: 0,
  })) })
  api.rename.mockResolvedValue({ name: '新名称' })
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(Terminals)
  installEnterDirective(app)
  cleanup = () => { app.unmount(); host.remove() }
  app.mount(host)
  const title = () => host.querySelector('.terminal-heading .is-header')?.textContent
  await vi.waitFor(() => expect(title()).toBe('甲'))
  const row = host.querySelectorAll('.terminal-item')[1]!
  for (const key of ['Escape', 'Enter']) {
    row.querySelector<HTMLButtonElement>('.exp-session-rename-btn')!.click()
    await nextTick()
    const input = row.querySelector('input')!
    input.value = '新名称'
    input.dispatchEvent(new Event('input'))
    input.dispatchEvent(new KeyboardEvent('keydown', { key }))
    await nextTick()
    expect(api.rename).toHaveBeenCalledTimes(key === 'Escape' ? 0 : 1)
    expect(title()).toBe('甲')
  }
  expect(api.rename).toHaveBeenCalledWith('乙', '新名称')
  const current = host.querySelector('[data-pty="甲"]')
  expect(current).toBeTruthy()
  expect(host.querySelector('[data-pty="乙"]')).toBeNull()
  const toggle = row.querySelector<HTMLButtonElement>('.terminal-toggle')!
  toggle.click()
  toggle.click()
  await vi.waitFor(() => expect(toggle.title).toBe('terminals.start'))
  expect(api.terminate).toHaveBeenCalledOnce()
  expect(api.terminate).toHaveBeenCalledWith('乙')
  api.reopen.mockResolvedValue({ status: 'idle' })
  toggle.click()
  toggle.click()
  await vi.waitFor(() => expect(host.querySelector('[data-pty="乙"]')?.getAttribute('data-paused')).toBe('false'))
  expect(api.reopen).toHaveBeenCalledOnce()
  expect(api.reopen).toHaveBeenCalledWith('乙')
  expect(host.querySelector('[data-pty="甲"]')).toBe(current)
  expect(title()).toBe('甲')
  for (const confirm of [false, true]) {
    vi.mocked(confirmDialog).mockResolvedValueOnce(confirm)
    row.querySelector<HTMLButtonElement>('.exp-session-del')!.click()
    await nextTick()
    await nextTick()
    expect(api.delete).toHaveBeenCalledTimes(confirm ? 1 : 0)
    await vi.waitFor(() => expect(row.isConnected).toBe(!confirm))
    expect(title()).toBe('甲')
  }
  expect(api.delete).toHaveBeenCalledWith('乙')
  expect(api.terminate).toHaveBeenCalledOnce()
  expect(api.list).toHaveBeenCalledOnce()
})
