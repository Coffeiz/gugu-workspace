// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// 浮动表头是克隆 thead 后挂在 .md-view / .tv-md 之外的浮层，
// 内联格式规则必须把 .md-floating-table-head 一起纳入作用域，否则克隆后只剩标签没有样式。
const markdownCss = readFileSync(
  resolve(process.cwd(), 'src/shared/assets/styles/components/markdown.css'),
  'utf8',
).replace(/\r\n/g, '\n')

const inlineScope = ':is(.md-view, .tv-md, .md-preview, .ne-body .ProseMirror, .md-floating-table-head)'
const chatLinkScope = ':is(.md-view, .md-floating-table-head)'

describe('浮动表头共享 Markdown 行内格式契约', () => {
  it('加粗、斜体、行内代码与链接规则同时匹配 .md-floating-table-head', () => {
    expect(markdownCss).toContain(inlineScope + ' strong {')
    expect(markdownCss).toContain(inlineScope + ' em {')
    expect(markdownCss).toContain(inlineScope + ' code:not(pre code) {')
    expect(markdownCss).toContain(inlineScope + ' a[href]:not(.chat-inline-link, .chat-smart-row, .chat-smart-button, .chat-smart-object) {')
  })

  it('聊天行内链接在浮动表头内保持语义色并继承到加粗与行内代码', () => {
    expect(markdownCss).toContain(chatLinkScope + ' a[href].chat-inline-link {')
    expect(markdownCss).toContain(chatLinkScope + ' a[href].chat-inline-link:hover {')
    expect(markdownCss).toContain(chatLinkScope + ' .chat-inline-link :is(strong, code) { color: inherit; }')
  })
})
