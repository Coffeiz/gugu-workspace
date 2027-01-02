import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import type { PreviewSourceLines } from '@gugu/desktop-contracts/file-preview'

type Lines = PreviewSourceLines | undefined
const locate = StateEffect.define<Lines>()
const singleMark = Decoration.line({ class: 'cm-source-target cm-source-target-start cm-source-target-end' })
const startMark = Decoration.line({ class: 'cm-source-target cm-source-target-start' })
const midMark = Decoration.line({ class: 'cm-source-target' })
const endMark = Decoration.line({ class: 'cm-source-target cm-source-target-end' })
const MAX_DECORATED_LINES = 500

function buildDecorations(doc: { lines: number; line(n: number): { from: number } }, lines: Lines): DecorationSet {
  if (!lines || lines.start > doc.lines) return Decoration.none
  const start = Math.max(1, lines.start)
  const end = Math.min(doc.lines, lines.end, start + MAX_DECORATED_LINES - 1)
  if (start > end) return Decoration.none
  const marks = []
  for (let n = start; n <= end; n++) {
    const deco = start === end ? singleMark : n === start ? startMark : n === end ? endMark : midMark
    marks.push(deco.range(doc.line(n).from))
  }
  return Decoration.set(marks)
}

// 使用 StateField 直接维护目标行范围装饰，避免首次 scrollIntoView 尚未更新 visibleRanges 时漏掉高亮。
export const sourceLineExtension = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, tr) {
    if (tr.docChanged) return Decoration.none
    for (const effect of tr.effects) {
      if (effect.is(locate)) return buildDecorations(tr.state.doc, effect.value)
    }
    return decorations
  },
  provide: field => EditorView.decorations.from(field),
})

const fadeTimers = new WeakMap<EditorView, ReturnType<typeof setTimeout>>()
const HIGHLIGHT_DURATION_MS = 1900

export function revealSourceLines(view: EditorView, lines: Lines) {
  const prev = fadeTimers.get(view)
  if (prev) clearTimeout(prev)
  const doc = view.state.doc
  if (!lines || lines.start > doc.lines) {
    view.dispatch({ effects: locate.of(undefined) })
    return
  }
  view.dispatch({ effects: [locate.of(lines), EditorView.scrollIntoView(doc.line(lines.start).from, { y: 'center' })] })
  fadeTimers.set(view, setTimeout(() => {
    fadeTimers.delete(view)
    if (view.dom.isConnected) view.dispatch({ effects: locate.of(undefined) })
  }, HIGHLIGHT_DURATION_MS))
}
