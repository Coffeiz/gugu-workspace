// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { i18n } from '@/i18n'
import { mdToPreviewHtml } from '@/composables/mind/useMindEditor'
import { handleMarkdownCodeCopyClick } from '@/components/common/content/markdownCodeBlock'

const { showAppError } = vi.hoisted(() => ({ showAppError: vi.fn() }))
vi.mock('@/composables/core/useAppToast', () => ({ showAppError }))

const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand')
const labels = () => ({
  copy: i18n.global.t('chatUi.copy'),
  copied: i18n.global.t('chatUi.copied'),
  copyFailed: i18n.global.t('chatUi.copyFailed'),
})

afterEach(() => {
  if (originalExecCommand) Object.defineProperty(document, 'execCommand', originalExecCommand)
  else Reflect.deleteProperty(document, 'execCommand')
  showAppError.mockClear()
  document.body.replaceChildren()
  vi.useRealTimers()
})

function renderPreview(md = '```js\nconst x = 1\n```'): HTMLElement {
  const root = document.createElement('div')
  root.className = 'md-preview'
  root.innerHTML = mdToPreviewHtml(md)
  document.body.append(root)
  return root
}

describe('思维笔记只读预览的代码块复制按钮', () => {
  it.each([false, true])('事件委托消费点击并按复制结果显示反馈（成功=%s）', async success => {
    vi.useFakeTimers()
    const execCommand = vi.fn(() => success)
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand })
    const root = renderPreview()
    const handled: boolean[] = []
    root.addEventListener('click', e => { handled.push(handleMarkdownCodeCopyClick(e, root, labels())) })
    const button = root.querySelector<HTMLButtonElement>('button.md-copy-btn')!
    button.click()
    await nextTick()
    expect(handled).toEqual([true])
    expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy')
    expect(showAppError).toHaveBeenCalledTimes(success ? 0 : 1)
    expect(button.textContent).toBe(success ? `${labels().copied} ✓` : labels().copy)
    await vi.advanceTimersByTimeAsync(1200)
    expect(button.textContent).toBe(labels().copy)
  })

  it('点代码块正文不会被当成复制点击', () => {
    const execCommand = vi.fn(() => true)
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand })
    const root = renderPreview()
    let handled = true
    root.addEventListener('click', e => { handled = handleMarkdownCodeCopyClick(e, root, labels()) })
    root.querySelector('pre > code')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(handled).toBe(false)
    expect(execCommand).not.toHaveBeenCalled()
  })
})
