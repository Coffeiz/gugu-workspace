import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref, h } from 'vue'
import { createI18n } from 'vue-i18n'
import { terminalUi } from '@/i18n/sections/workspace/terminal'
import { localPtyAccessKey, type CreateLocalPty } from '@/views/Terminals/localPtyAccess'
import InteractivePtyTerminal from '@/views/Terminals/components/InteractivePtyTerminal.vue'

vi.mock('xterm', () => ({ Terminal: class {
  cols = 80
  rows = 24
  buffer = { active: { length: 0 } }
  loadAddon() {}
  open() {}
  options = { cursorBlink: false }
  focus() {}
  blur() {}
  onData() {}
  write() {}
  dispose() {}
} }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }))
vi.mock('@/services/authSession', () => ({ handleUnauthorized: vi.fn() }))

class Socket {
  static readonly OPEN = 1
  static readonly CLOSED = 3
  static readonly connections: Socket[] = []
  readyState = Socket.OPEN
  sent: unknown[] = []
  onmessage?: (event: { data: string }) => void
  onclose?: (event: { code: number }) => void
  constructor() { Socket.connections.push(this) }
  send(data: string) { this.sent.push(JSON.parse(data)) }
  receive(value: object) { this.onmessage?.({ data: JSON.stringify(value) }) }
  end(code: number) { this.readyState = Socket.CLOSED; this.onclose?.({ code }) }
  close() { this.end(1000) }
}

let cleanup: (() => void) | undefined
beforeEach(() => {
  Socket.connections.length = 0
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
})
afterEach(() => { cleanup?.(); cleanup = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

function render(takeCommand?: () => { command: string; execute: boolean }, desktopPty?: CreateLocalPty) {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(InteractivePtyTerminal, { terminalId: 'synthetic-terminal', takeCommand, desktop: !!desktopPty })
  if (desktopPty) app.provide(localPtyAccessKey, desktopPty)
  app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': { terminalUi: terminalUi['zh-CN'] } } }))
  app.mount(host)
  cleanup = () => { app.unmount(); host.remove() }
  return host
}

it('握手后的启动错误保留具体原因并等待手动重试', async () => {
  const host = render()
  const socket = Socket.connections[0]!
  expect(socket.sent).toEqual([])
  socket.receive({ type: 'error', errorCode: 'pty_setup_failed', message: 'PTY 启动失败' })
  socket.end(4409)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(Socket.connections).toHaveLength(1)
  expect(host.querySelector('[role="status"]')?.textContent).toBe('PTY 启动失败')
  host.querySelector('button')?.click()
  expect(Socket.connections).toHaveLength(2)
  const resumed = Socket.connections[1]!
  resumed.receive({ type: 'ready' })
  await nextTick()
  expect(resumed.sent).toContainEqual({ type: 'resize', cols: 80, rows: 24 })
  expect(host.querySelector('[role="status"]')).toBeNull()
})

it('连接持续中断时自动重试次数有上限', async () => {
  const host = render()
  for (let attempt = 0; attempt <= 5; attempt++) {
    Socket.connections[attempt]!.end(1006)
    await vi.advanceTimersByTimeAsync(5100)
  }
  expect(Socket.connections).toHaveLength(6)
  expect(host.querySelector('button')?.textContent).toContain('重试连接')
})

it.each([true, false])('首次连接就绪为 %s 时，断线重连不重发代码块命令', async ready => {
  render(() => ({ command: 'echo sample', execute: true }))
  const first = Socket.connections[0]!
  first.receive({ type: 'status' })
  expect(first.sent).toEqual([])
  if (ready) {
    first.receive({ type: 'output', data: btoa('gugu-sandbox:/workspace$ ') })
    first.receive({ type: 'ready', fresh: true })
    first.receive({ type: 'ready', fresh: true })
  }
  first.end(1006)
  await vi.advanceTimersByTimeAsync(5000)
  const second = Socket.connections[1]!
  second.receive({ type: 'ready' })
  const inputs = Socket.connections.flatMap(socket => socket.sent).filter((data: any) => data.type === 'input')
  expect(inputs).toEqual(ready ? [{ type: 'input', data: 'echo sample\r' }] : [])
})

it('已有进程的重连握手不写入代码块', () => {
  render(() => ({ command: 'echo sample', execute: true }))
  const socket = Socket.connections[0]!
  socket.receive({ type: 'ready', fresh: false })
  expect(socket.sent).not.toContainEqual(expect.objectContaining({ type: 'input' }))
})

it('已停止终端启动后只输入，运行中再次输入不重启、不发回车', async () => {
  const token = ref('one')
  const host = document.createElement('div')
  const app = createApp({ render: () => h(InteractivePtyTerminal, {
    terminalId: 'test', insertToken: token.value,
    takeCommand: () => ({ command: token.value, execute: false }),
  }) })
  app.use(createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': { terminalUi: terminalUi['zh-CN'] } } }))
  app.mount(host)
  cleanup = () => app.unmount()
  const socket = Socket.connections[0]!
  socket.receive({ type: 'ready', fresh: true })
  socket.receive({ type: 'output', data: btoa('Welcome\r\n\x1b[?20') })
  await vi.advanceTimersByTimeAsync(900)
  expect(socket.sent.filter((data: any) => data.type === 'input')).toEqual([])
  socket.receive({ type: 'output', data: btoa('04h') })
  token.value = 'two'
  await nextTick()
  await vi.advanceTimersByTimeAsync(1000)
  expect(Socket.connections).toHaveLength(1)
  expect(socket.sent.filter((data: any) => data.type === 'input')).toEqual([
    { type: 'input', data: 'one' }, { type: 'input', data: 'two' },
  ])
})

it('桌面 zsh 启动标记不会触发提前回显，提示符到达后仅填入一次', () => {
  let events!: Parameters<CreateLocalPty>[1]
  const input = vi.fn()
  render(() => ({ command: 'echo sample', execute: false }), (_, callbacks) => {
    events = callbacks
    return { input, open: async () => {}, resize() {}, close: async () => {} }
  })
  events.ready()
  events.output('\x1b[7m%\x1b[0m ')
  expect(input).not.toHaveBeenCalled()
  events.output('\r\nproject % \x1b[K')
  events.output('\x1b[?2004h')
  expect(input.mock.calls).toEqual([['echo sample']])
})
