import { StateEffect } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import type { PreviewSourceLines } from '@gugu/desktop-contracts/file-preview'

type Lines = PreviewSourceLines | undefined
const locate = StateEffect.define<Lines>()
const mark = Decoration.line({ class: 'cm-source-target' })

// 只装饰可见行，大范围链接无需为整个文档分配标记。编辑后行号已可能过时。
export const sourceLineExtension = ViewPlugin.fromClass(class {
  lines: Lines
  decorations = Decoration.none
  update(update: ViewUpdate) {
    let changed = update.viewportChanged || update.docChanged
    for (const tr of update.transactions) {
      if (tr.docChanged) this.lines = undefined
      for (const effect of tr.effects) {
        if (effect.is(locate)) {
          this.lines = effect.value
          changed = true
        }
      }
    }
    if (!changed) return
    const { doc } = update.state
    const marks = []
    let last = 0
    if (this.lines) for (const { from, to } of update.view.visibleRanges) {
      const start = Math.max(last + 1, this.lines.start, doc.lineAt(from).number)
      last = Math.min(this.lines.end, doc.lineAt(to).number)
      for (let n = start; n <= last; n++) marks.push(mark.range(doc.line(n).from))
    }
    this.decorations = Decoration.set(marks)
  }
}, { decorations: plugin => plugin.decorations })

export function revealSourceLines(view: EditorView, lines: Lines) {
  const doc = view.state.doc
  if (!lines || lines.start > doc.lines) {
    view.dispatch({ effects: locate.of(undefined) })
    return
  }
  view.dispatch({ effects: [locate.of(lines), EditorView.scrollIntoView(doc.line(lines.start).from, { y: 'center' })] })
}
