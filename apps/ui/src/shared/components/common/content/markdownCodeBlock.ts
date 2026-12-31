import { showAppError } from '@/composables/core/useAppToast'
import { copyTextToClipboard } from '../chat/messages/copyTextToClipboard'

/** 代码块复制按钮的三段文案（沿用 chatUi.copy / copied / copyFailed）。 */
export interface MarkdownCodeCopyLabels {
  copy: string
  copied: string
  copyFailed: string
}

/** 复制代码块正文；失败时统一弹 AppToast。返回是否写入成功。 */
export async function copyCodeBlockText(
  text: string,
  labels: Pick<MarkdownCodeCopyLabels, 'copyFailed'>,
): Promise<boolean> {
  if (await copyTextToClipboard(text)) return true
  showAppError(labels.copyFailed)
  return false
}

/** 文本型复制按钮的反馈：成功后 1.2s 显示「已复制 ✓」再恢复。 */
export async function copyCodeBlockWithButton(
  button: HTMLButtonElement,
  text: string,
  labels: MarkdownCodeCopyLabels,
): Promise<void> {
  // 直接 await copyTextToClipboard（不再多套一层 async）：按钮反馈仍在这一轮微任务内落到 DOM，
  // 与改造前 MarkdownView 里 inline 处理器的时序一致。
  if (!await copyTextToClipboard(text)) {
    showAppError(labels.copyFailed)
    return
  }
  button.textContent = `${labels.copied} ✓`
  setTimeout(() => { button.textContent = labels.copy }, 1200)
}

/**
 * 事件委托：处理 .md-code-block 内 button.md-copy-btn 的点击。
 * 返回 true 表示这次点击已被复制按钮消费，调用方应停止后续行为（例如进入编辑态/展开草稿条）。
 * 只处理 root 内的代码块，嵌套容器各自委托时不会误触。
 */
export function handleMarkdownCodeCopyClick(
  event: MouseEvent,
  root: Element | null,
  labels: MarkdownCodeCopyLabels,
): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const button = target.closest<HTMLButtonElement>('button.md-copy-btn')
  const code = button?.closest('.md-code-block')?.querySelector('pre > code')
  if (!button || !code || (root && !root.contains(code))) return false
  event.preventDefault()
  void copyCodeBlockWithButton(button, code.textContent ?? '', labels)
  return true
}
