import { describe, expect, it } from 'vitest'
import { renderChatMd } from '@/components/common/gugu-chat/messages/markdown'
import { sanitizeChatHtml } from '@/utils/markdown'
import { decorateLocalLinks } from '@desktop/external-agents/utils/localFileLinks'

function renderLinks(markdown: string) {
  const host = document.createElement('div')
  host.innerHTML = sanitizeChatHtml(renderChatMd(markdown))
  return Array.from(host.querySelectorAll<HTMLAnchorElement>('a[href]')).map(anchor => ({
    href: anchor.getAttribute('href') ?? '',
    title: anchor.getAttribute('title') ?? '',
    text: anchor.textContent?.trim() ?? '',
  }))
}

describe('本地路径链接识别（咕咕聊天与外部智能体共享）', () => {
  it('识别正文行内、行内代码、标题、列表与表格中的文件和文件夹路径', () => {
    const markdown = [
      '已从 `/Users/demo/Desktop/workspace/gugu-demo` 导出 8 个 GIF。',
      '',
      '### 1 · 产物清单（/Users/demo/Desktop/workspace/gugu-demo/exports/runtime-readme-20261230/）',
      '',
      '| 文件绝对路径 | 大小 |',
      '| --- | --- |',
      '| `/Users/demo/Desktop/workspace/gugu-demo/exports/runtime-readme-20261230/kanban-drag-1-zh.gif` | 2.6 MB |',
      '| /home/demo/project/report.pdf | 1.2 MB |',
      '',
      '- 新增：/Users/demo/Desktop/workspace/gugu-demo/demo/runtimeShowcaseMotion.ts',
      '- Windows：`C:\\Users\\demo\\project\\notes.md`',
    ].join('\n')

    const links = renderLinks(markdown)
    expect(links.map(link => link.text)).toEqual([
      'gugu-demo',
      'runtime-readme-20261230',
      'kanban-drag-1-zh.gif',
      'report.pdf',
      'runtimeShowcaseMotion.ts',
      'notes.md',
    ])
    expect(links[0]!.href).toBe('gugu://resolve-library-link/' + encodeURIComponent('file:///Users/demo/Desktop/workspace/gugu-demo/'))
    expect(links[0]!.title).toBe('/Users/demo/Desktop/workspace/gugu-demo/')
    expect(links[1]!.href).toBe('gugu://resolve-library-link/' + encodeURIComponent('file:///Users/demo/Desktop/workspace/gugu-demo/exports/runtime-readme-20261230/'))
    expect(links[2]!.title).toBe('/Users/demo/Desktop/workspace/gugu-demo/exports/runtime-readme-20261230/kanban-drag-1-zh.gif')
    expect(links[3]!.href).toBe('gugu://resolve-library-link/' + encodeURIComponent('file:///home/demo/project/report.pdf'))
    expect(links[5]!.href).toBe('gugu://resolve-library-link/' + encodeURIComponent('file:///C:/Users/demo/project/notes.md'))
  })

  it('保留带空格的独占行或行内代码本地路径支持', () => {
    const standalone = renderLinks('/Users/demo/Documents/My Folder/生成图片 1.png')
    expect(standalone).toHaveLength(1)
    expect(standalone[0]!.text).toBe('生成图片 1.png')
    expect(standalone[0]!.title).toBe('/Users/demo/Documents/My Folder/生成图片 1.png')

    const inlineCode = renderLinks('输出文件 `C:\\Users\\demo\\My Folder\\报告 1.pdf` 已生成。')
    expect(inlineCode).toHaveLength(1)
    expect(inlineCode[0]!.text).toBe('报告 1.pdf')
    expect(inlineCode[0]!.title).toBe('C:\\Users\\demo\\My Folder\\报告 1.pdf')
  })

  it('跳过围栏代码块、既有链接内部、危险路径、过短根路径和普通 URL', () => {
    const markdown = [
      '```bash',
      'ls /Users/demo/Desktop/workspace/gugu-demo',
      '```',
      '',
      '不要重复包裹 [查看 /Users/demo/project/file.ts](https://example.com)',
      '不要识别 /Users/ 或 /home/ 或 /Users/demo/../secret.txt',
      '不要识别 https://example.com/Users/demo/project/file.png',
    ].join('\n')

    const links = renderLinks(markdown)
    expect(links).toHaveLength(2)
    expect(links[0]!.href).toBe('https://example.com')
    expect(links[1]!.href).toBe('https://example.com/Users/demo/project/file.png')
  })

  it('外部智能体 decorateLocalLinks 对文件夹显示短目录名并在 title 中保留完整路径', () => {
    const decorated = decorateLocalLinks(renderChatMd('目录：`/Users/demo/Desktop/workspace/gugu-demo/`'))
    const host = document.createElement('div')
    host.innerHTML = sanitizeChatHtml(decorated)
    const anchor = host.querySelector('a[href]')
    expect(anchor?.textContent?.trim()).toBe('gugu-demo')
    expect(anchor?.getAttribute('title')).toBe('/Users/demo/Desktop/workspace/gugu-demo/')
  })
})
