// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '@/utils/markdown'
import { mailReadingDocument } from '@/views/Mail/mailReadingDocument'

function read(html: string, theme: 'light' | 'dark') {
  return new DOMParser().parseFromString(mailReadingDocument(html, theme), 'text/html')
}

describe('邮件阅读配色与正文隔离', () => {
  it.each(['light', 'dark'] as const)('普通 Markdown 邮件跟随 %s 主题并保留列表', theme => {
    const doc = read(renderMarkdown('正文\n\n1. 事项一\n2. 事项二'), theme)
    expect(doc.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(theme)
    expect(doc.querySelectorAll('ol li')).toHaveLength(2)
  })

  it('暗色下保留模板配色且不直接加载外部图片', () => {
    const doc = read('<table style="color:#222"><tr><td>账单</td></tr></table><img src="https://example.test/a.png">', 'dark')
    expect(doc.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe('light')
    expect(doc.querySelector('table')?.style.color).toBeTruthy()
    expect(doc.querySelector('img')).toBeNull()
  })
})
