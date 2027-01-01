// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { i18n } from '@/i18n'
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import { renderChatMd } from '@/components/common/chat/messages/markdown'
import { sanitizeChatHtml } from '@/utils/markdown'

it('聊天图片不使用客户端基址，不允许伪造组件挂载点或通过候选源绕过限制', () => {
  const node = document.createElement('template')
  for (const src of ['logo.png', '/api/file', '//cdn.example/logo', 'file:///demo', 'data:image/svg+xml,x',
    'http://site.example/x', 'https://user@site.example/x', 'https://site.example/x?token=test',
    'https://localhost/a', 'https://[::1]/x', 'https://0x7f000001/x', 'https://a.local/x']) {
    node.innerHTML = sanitizeChatHtml(`<picture><source srcset="/a"><img src="${src}" srcset="/b" onerror="x()"></picture>
      <span data-md-image-slot="/api/file"></span>`)
    expect(node.content.querySelector('[src],[srcset],[onerror],[data-md-image-slot]')).toBeNull()
  }
})

it('流式追加不重试失败的图片，点击重试只恢复该图，历史相对路径保留说明', async () => {
  const host = document.createElement('div')
  const md = ref('[![封面](https://cdn.example/cover.png)](https://example.test)\n\n![旧图](cover.png)')
  const app = createApp(() => h(MarkdownView, { html: renderChatMd(md.value), chat: true, streamMotion: true }))
  app.use(i18n).mount(host)
  try {
    await nextTick()
    expect(host.textContent).toContain('旧图')
    expect(host.querySelectorAll('img')).toHaveLength(1)
    const image = host.querySelector('img')!
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(host.textContent).toContain('封面')
    expect(host.querySelectorAll('button')).toHaveLength(1)
    md.value += '\n\n新段落'
    await nextTick()
    expect(host.querySelector('img')).toBeNull()
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    host.querySelector('button')!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    await nextTick()
    expect(host.querySelector('img')?.src).toBe('https://cdn.example/cover.png')
    expect(host.querySelector('button')).toBeNull()
  } finally { app.unmount() }
})
