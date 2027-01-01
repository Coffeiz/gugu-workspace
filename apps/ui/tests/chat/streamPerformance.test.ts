import { afterEach, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick, reactive, ref } from 'vue'
import { createMarkdownTableViewport } from '@/components/common/content/markdownTableViewport'
import { createChatRowProjector } from '@/components/common/chat/messages/tools/toolActivity'
import { createStreamMarkdownRenderer, renderMdStream } from '@/components/common/chat/messages/markdown'
import { chatPageActiveKey } from '@/components/common/chat/sessions/sessionLifecycle'
import { useStreamText } from '@/components/common/chat/run/useStreamText'
import { createMarkdownStreamMotion } from '@/components/common/content/markdownStreamMotion'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('长表逐字追加、修改旧行、插入链接和结束表格均与完整渲染相同', () => {
  const render = createStreamMarkdownRenderer()
  const table = '| 编号 | 地名 |\n|---|---|\n' + '| 01 | 合成城市名称 |\n'.repeat(40)
  let text = table
  expect(render(text).join('')).toBe(renderMdStream(text))
  for (const char of '| 02 | 新城市 |\n| 03 | 🪶 |\n') {
    text += char
    expect(render(text).join('')).toBe(renderMdStream(text))
  }
  for (const value of [text.replace('01', '10'), table, table + '| [链接](https://example.org) | 文字 |', table + '\n正文']) {
    expect(render(value).join('')).toBe(renderMdStream(value))
  }
})

it('离页停止播放，后台累积文本在返回时一次对齐，卸载取消后续帧', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const active = ref(true)
  const text = ref('正在生成')
  const app = createApp({
    setup() {
      const view = useStreamText(() => ({ key: 'a', text: text.value, streaming: true, hasFollowingMessage: false }))
      return () => h('p', view.displayed.value)
    },
  })
  app.provide(chatPageActiveKey, active)
  const host = document.createElement('div')
  app.mount(host)
  try {
    const previous = host.textContent
    active.value = false
    await nextTick()
    text.value += '后台内容'
    await vi.advanceTimersByTimeAsync(500)
    expect(host.textContent).toBe(previous)
    active.value = true
    await nextTick()
    expect(host.textContent).toBe(text.value)
    text.value += '新字'
    await nextTick()
    await vi.advanceTimersByTimeAsync(100)
    expect(host.textContent).toBe(text.value)
    text.value += '待取消'
    await nextTick()
    vi.advanceTimersByTime(25)
  } finally {
    app.unmount()
  }
  expect(vi.getTimerCount()).toBe(0)
})

it('连续增量只为新增片段启动动画，旧片段保持播放，结束后保留行内格式', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const root = document.createElement('div')
  const motion = createMarkdownStreamMotion()
  root.innerHTML = '<strong>第一批</strong>'
  const clear = motion(root, true)
  const first = root.querySelector('span')
  clear?.()
  root.append('第二批')
  const finish = motion(root, true)
  expect(root.querySelector('strong span')).toBe(first)
  expect(root.querySelectorAll('span')).toHaveLength(2)
  finish?.()
  expect(root.innerHTML).toBe('<strong>第一批</strong>第二批')
})

it('仅空正文边界和终态更新分组，正文继续响应每次追加', () => {
  const message = reactive({ id: 1, role: 'ai', text: '', time: '', streaming: true })
  const project = createChatRowProjector()
  const rows = computed(() => project([message]).rows)
  expect(rows.value).toHaveLength(0)
  message.text = '第一段'
  const first = rows.value
  expect(first).toHaveLength(1)
  message.text += '第二段'
  expect(rows.value).toBe(first)
  expect(first[0].msg.text).toBe('第一段第二段')
  message.text = ''
  expect(rows.value).toHaveLength(0)
  message.streaming = false
  message.text = '完成'
  expect(rows.value[0].msg.text).toBe('完成')
})

it('输入时合并多个回复的展示帧，取消一个回复不影响另一个', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const text = ref('首')
  const showFirst = ref(true)
  const Reply = {
    setup() {
      const view = useStreamText(() => ({ key: 'a', text: text.value, streaming: true, hasFollowingMessage: false }))
      return () => h('p', view.displayed.value)
    },
  }
  const app = createApp(() => h('div', [showFirst.value && h(Reply, { key: 1 }), h(Reply, { key: 2 })]))
  const host = document.createElement('div')
  app.mount(host)
  try {
    await nextTick()
    document.dispatchEvent(new Event('beforeinput'))
    text.value += '后续内容'
    await nextTick()
    await vi.advanceTimersByTimeAsync(50)
    expect(host.textContent).toBe('首首')
    await vi.advanceTimersByTimeAsync(25)
    showFirst.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(25)
    expect(host.textContent).toBe(text.value)
  } finally {
    app.unmount()
  }
  expect(vi.getTimerCount()).toBe(0)
})

it('浮动表头随列宽和标题更新，单纯追加表体时保留同一表头', () => {
  vi.useFakeTimers()
  const host = document.createElement('div')
  host.innerHTML = '<article><div class="md-table-scroll"><table><thead><tr><th>地区</th></tr></thead><tbody></tbody></table></div></article>'
  document.body.append(host)
  const content = host.querySelector('article')!
  const cell = content.querySelector('th')!
  let width = 150
  Object.defineProperties(host, { offsetWidth: { value: 300 }, offsetHeight: { value: 200 }, clientHeight: { value: 200 } })
  host.getBoundingClientRect = () => new DOMRect(0, 0, 300, 200)
  content.firstElementChild!.getBoundingClientRect = () => new DOMRect(0, -60, 300, 400)
  content.querySelector('thead')!.getBoundingClientRect = () => new DOMRect(0, -60, 300, 24)
  cell.getBoundingClientRect = () => new DOMRect(0, -60, width, 24)
  const viewport = createMarkdownTableViewport(host, content, host)
  const header = () => {
    viewport.refresh()
    vi.advanceTimersByTime(20)
    return host.querySelector<HTMLElement>('.md-floating-table-head th')!
  }
  try {
    const first = header()
    expect(first.textContent).toBe('地区')
    content.querySelector('tbody')!.insertRow().insertCell().textContent = '示例'
    expect(header()).toBe(first)
    width = 190
    expect(header().style.width).toBe('190px')
    cell.textContent = '城市'
    expect(header().textContent).toBe('城市')
  } finally {
    viewport.dispose()
    host.remove()
  }
})
