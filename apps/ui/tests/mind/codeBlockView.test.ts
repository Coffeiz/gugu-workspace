// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { i18n } from '@/i18n'
import { mindExtensions } from '@/composables/mind/useMindEditor'

const { showAppError } = vi.hoisted(() => ({ showAppError: vi.fn() }))
vi.mock('@/composables/core/useAppToast', () => ({ showAppError }))

const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand')

afterEach(() => {
  if (originalExecCommand) Object.defineProperty(document, 'execCommand', originalExecCommand)
  else Reflect.deleteProperty(document, 'execCommand')
  showAppError.mockClear()
  document.body.replaceChildren()
  vi.useRealTimers()
})

async function mountEditor() {
  const host = document.createElement('div')
  document.body.append(host)
  const Root = defineComponent({
    setup() {
      const editor = useEditor({
        extensions: mindExtensions(),
        content: '<pre><code class="language-js">const x = 1</code></pre>',
      })
      return () => editor.value ? h(EditorContent, { editor: editor.value }) : null
    },
  })
  const app = createApp(Root).use(i18n)
  app.mount(host)
  for (let i = 0; i < 4; i++) await nextTick()
  return { app, host }
}

describe('思维笔记编辑态代码块（CodeBlockView）', () => {
  it('渲染共享结构与复制按钮，点击只复制节点正文并给出反馈', async () => {
    vi.useFakeTimers()
    const writeText = vi.fn(async () => undefined)
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const { app, host } = await mountEditor()
    try {
      const block = host.querySelector('.ProseMirror .md-code-block')
      expect(block).not.toBeNull()
      expect(block!.querySelector('.md-code-header .md-code-lang')?.textContent).toBe('js')
      const button = block!.querySelector<HTMLButtonElement>('button.md-copy-btn')
      expect(button).not.toBeNull()
      expect(button!.getAttribute('contenteditable')).toBe('false')
      expect(button!.textContent).toBe(i18n.global.t('chatUi.copy'))
      button!.click()
      // 复制是异步的（await 剪贴板写入后再翻转 copied 状态），把微任务队列跑空再断言渲染结果。
      for (let i = 0; i < 6; i++) await Promise.resolve()
      await nextTick()
      // 只复制代码正文，不把语言标签 / 按钮文案带进剪贴板。
      expect(writeText).toHaveBeenCalledExactlyOnceWith('const x = 1')
      expect(showAppError).not.toHaveBeenCalled()
      expect(button!.textContent).toBe(`${i18n.global.t('chatUi.copied')} ✓`)
      await vi.advanceTimersByTimeAsync(1200)
      await nextTick()
      expect(button!.textContent).toBe(i18n.global.t('chatUi.copy'))
    } finally {
      app.unmount()
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })
})
