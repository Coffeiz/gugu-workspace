// @vitest-environment jsdom
import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { projectAccessKey } from '@/api/projects'
import { desktopProjectAccess } from '@desktop/projects/access'
import { mindAccessKey } from '@/services/mindAccess'
import { desktopMindAccess } from '@desktop/mind/access'
import { i18n } from '@/i18n'
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import ExternalReply from '@desktop/external-agents/components/ExternalReply.vue'
import { renderChatMd, renderMdStream } from '@/components/common/gugu-chat/messages/markdown'
import { parseChatSvg } from '@/utils/chart/chatSvg'

const drawing = '<svg viewBox="0 0 40 30">\n<circle r="8" fill="red"/>\n</svg>'
const fenced = '```svg\n' + drawing + '\n```'
afterEach(() => vi.unstubAllGlobals())

it('咕咕与外部回复共用预览、源码和复制，其他代码块保留原样', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const host = document.createElement('div')
  const app = createApp(() => h('div', [
    h(MarkdownView, { chat: true, html: renderChatMd('预览\n' + drawing + '\n\n```xml\n' + drawing + '\n```') }),
    h(ExternalReply, { message: { id: '1', role: 'assistant', text: fenced, createdAt: '' }, hasFollowingMessage: true }),
  ])).use(i18n).use(createPinia())
    .use(createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] }))
    .provide(mindAccessKey, desktopMindAccess)
    .provide(projectAccessKey, desktopProjectAccess)
  try {
    app.mount(host)
    await nextTick()
    expect(host.querySelectorAll('img')).toHaveLength(2)
    expect(host.querySelector('pre code')?.textContent).toContain('<svg')
    expect(host.querySelector('svg circle')).toBeNull()
    const image = host.querySelector('img')!
    host.querySelector<HTMLButtonElement>('[data-chart-action="zoom-in"]')!.click()
    expect(image.style.transform).toContain('scale(1.25)')
    host.querySelector<HTMLButtonElement>('[data-chart-action="reset"]')!.click()
    expect(image.style.transform).toContain('scale(1)')
    const source = host.querySelector<HTMLButtonElement>('[data-chart-action="toggle-source"]')!
    const copy = host.querySelector<HTMLButtonElement>('[data-chart-action="copy"]')!
    source.click()
    await nextTick()
    expect(host.querySelector('.md-mermaid-source-view')?.textContent).toContain('<circle')
    copy.click()
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('xmlns="http://www.w3.org/2000/svg"'))
  } finally { app.unmount() }
})

it.each(['', '```svg\n'])('流式未完成标签不泄漏或导出，收尾保留后续正文 %s', async prefix => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const text = ref(prefix + '<svg viewBox="0 0 40 30"><g><rect width="5"/><path d="M')
  const stream = ref(true)
  const host = document.createElement('div')
  const app = createApp(() => h(MarkdownView, { chat: true, streamMotion: stream.value,
    html: stream.value ? renderMdStream(text.value) : renderChatMd(text.value) })).use(i18n)
  try {
    app.mount(host)
    await nextTick()
    expect(decodeURIComponent(host.querySelector('img')!.src)).toContain('<rect')
    expect(host.querySelector('.md-chart-controls button')).toBeNull()
    text.value += '0 0"/></g></svg>' + (prefix ? '\n```' : '') + '\n\n继续'
    await nextTick()
    stream.value = false
    await nextTick()
    expect(host.querySelectorAll('.picture')).toHaveLength(1)
    expect(decodeURIComponent(host.querySelector('img')!.src)).toContain('<path')
    expect(host.querySelector('.md-chart-controls button')).toBeTruthy()
    expect(host.textContent).toContain('继续')
  } finally { app.unmount() }
})

it('安全导出禁止外部引用和活动内容，保留本图渐变', () => {
  for (const child of ['<script/>', '<foreignObject/>', '<image href="https://example.invalid"/>', '<style/>', '<animate/>', '<g>'])
    expect(parseChatSvg('<svg>' + child + '</svg>')).toBeNull()
  const svg = parseChatSvg('<svg onload="bad()"><path style="color:red" fill="url(#a)" stroke="url(https://example.invalid)"/></svg>')
  expect(svg?.outerHTML).toContain('url(#a)')
  expect(svg?.outerHTML).not.toMatch(/onload|style|example.invalid/)
})

it('SVG 放大复用图表工具栏，支持缩放、复位、关闭和卸载清理', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(() => h(MarkdownView, { chat: true, html: renderChatMd(fenced) })).use(i18n)
  try {
    app.mount(host)
    await nextTick()
    const trigger = host.querySelector<HTMLButtonElement>('.picture')!
    trigger.focus()
    trigger.click()
    const dialog = document.querySelector('dialog[open]')!
    const image = dialog.querySelector('img')!
    expect(image.src).toMatch(/^data:image\/svg\+xml/)
    const zoom = dialog.querySelector<HTMLElement>('.iv-tb-pct')!
    expect(zoom.textContent?.trim()).toBe('100%')
    image.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1 }))
    expect(zoom.textContent?.trim()).toBe('110%')
    zoom.click()
    expect(zoom.textContent?.trim()).toBe('100%')
    expect(dialog.querySelector('.iv-toolbar .app-close-button')).toBeNull()
    const fade = Promise.withResolvers<void>()
    Object.defineProperty(dialog, 'getAnimations', {
      value: () => [{ transitionProperty: 'opacity', finished: fade.promise }],
    })
    dialog.querySelector<HTMLButtonElement>('.plb-toolbar button')!.click()
    expect(dialog.isConnected).toBe(true)
    fade.resolve()
    await fade.promise
    await nextTick()
    expect(dialog.isConnected).toBe(false)
    expect(document.activeElement).toBe(trigger)
    trigger.click()
    expect(document.querySelector('dialog[open]')).toBeTruthy()
  } finally {
    app.unmount()
    host.remove()
  }
  expect(document.querySelector('dialog[open]')).toBeNull()
})

const smartFence = (body:string) => ['```gugu-ui',body,'```'].join('\n')

it('内嵌 SVG 在咕咕和外部回复中使用同一安全图片，XML 内部换行不消耗 DSL 层级', async () => {
  const text = smartFence(`@hero {
  @svg(alt: "日落") {
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30">
      <defs><linearGradient id="sky"><stop stop-color="token:teal"/></linearGradient></defs>
      <g>
       <rect width="40" height="30" fill="url(#sky)"/>
      </g>
    </svg>
  }
  @text("采风计划")
}`)
  const host = document.createElement('div')
  const app = createApp(() => h('div', [
    h(MarkdownView, { chat: true, html: renderChatMd(text) }),
    h(ExternalReply, { message: { id:'2', role:'assistant', text, createdAt:'' }, hasFollowingMessage:true }),
  ])).use(i18n).use(createPinia())
    .use(createRouter({ history:createMemoryHistory(), routes:[{path:'/', component:{render:()=>null}}] }))
    .provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  try {
    app.mount(host)
    await nextTick()
    const pictures = Array.from(host.querySelectorAll<HTMLImageElement>('img[alt="日落"]'))
    expect(pictures).toHaveLength(2)
    for (const img of pictures) {
      const src = decodeURIComponent(img.src)
      expect(src).toMatch(/^data:image\/svg\+xml/)
      expect(src).toContain('url(#sky)')
      expect(src).toMatch(/stop-color="#[a-f0-9]{6}"/i)
      expect(img.closest('.chat-smart-view')?.textContent).toContain('采风计划')
    }
    expect(host.querySelector('svg linearGradient')).toBeNull()
    expect(host.querySelector('[data-smart-objects]')).toBeNull()
  } finally { app.unmount() }
})

it.each([
  '<svg/>', '<svg viewBox="0 0 -2 1"/>', '<svg viewBox="0 0 4 4"><g></svg>',
  ...['<script/>','<style/>','<foreignObject/>','<animate/>','<image href="https://example.com"/>',
    '<g onclick="bad()"/>','<path style="fill:red"/>','<path fill="url(https://example.com)"/>',
    '<path fill="token:unknown"/>'].map(tag=>`<svg viewBox="0 0 4 4">${tag}</svg>`),
])('无效或非静态内嵌图只报当前行错误，保留后续组件 %s', xml => {
  const host = document.createElement('div')
  host.innerHTML = renderChatMd(smartFence(`@stack {
  @svg(alt: "示例") {
    ${xml}
  }
  @text("继续显示")
}`))
  expect(host.querySelector('[data-smart-error="svgHint"]')).not.toBeNull()
  expect(host.querySelector('.md-svg-slot,script,img,svg')).toBeNull()
  expect(host.textContent).toContain('继续显示')
})
it('未闭合的内嵌图不提前显示源码或报错，收尾后仅出现一次', () => {
  const prefix = '```gugu-ui\n@svg("示例") {\n  <svg viewBox="0 0 40 30">\n    <path d="M'
  expect(renderMdStream(prefix)).not.toMatch(/<path|&lt;path|data-smart-error|md-svg-slot/)
  const complete = prefix+'0 0"/>\n  </svg>\n}\n@text("后续内容")\n```'
  expect(renderMdStream(complete).match(/md-svg-slot/g)).toHaveLength(1)
  expect(renderChatMd(complete)).toContain('后续内容')
})

it('折叠区展开后复制的是可独立解析的静态图，颜色已解析', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard:{ writeText } })
  const html = renderChatMd(smartFence(`@collapse(label: "路线详情") {
  @svg(alt: "示意图") {
    <svg viewBox="0 0 10 10">
      <circle cx="5" cy="5" r="3" fill="token:indigo"/>
    </svg>
  }
}`))
  const host = document.createElement('div')
  const app = createApp(() => h(MarkdownView, { chat:true, html })).use(i18n)
  try {
    app.mount(host)
    await nextTick()
    const details = host.querySelector('details')!
    expect(details.open).toBe(false)
    details.querySelector('summary')!.click()
    expect(details.open).toBe(true)
    details.querySelector<HTMLButtonElement>('[data-chart-action="copy"]')!.click()
    expect(writeText).toHaveBeenCalledTimes(1)
    const source = writeText.mock.calls[0]![0]
    expect(source).not.toContain('token:')
    expect(parseChatSvg(source)?.querySelector('circle')?.getAttribute('fill')).toMatch(/^#[0-9a-f]{6}$/i)
  } finally { app.unmount() }
})
