import { libraryLinkPattern } from '@/components/common/gugu-chat/messages/useChatFileTargets'
import { chatInlineFileIcon, chatInlineLinkClass } from '@/components/common/gugu-chat/messages/chatInlineLinks'

const suffix = /(?:#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?|:(\d+)(?::\d+)?)$/i

export function localFileLink(href: string) {
  try {
    const wrapped = libraryLinkPattern.exec(href)
    const raw = wrapped ? decodeURIComponent(wrapped[1]!) : href
    if (!raw || raw.length > 16384 || /%(?:2f|5c)/i.test(raw)) return
    const fileUrl = /^file:\/\/\/(?!\/)/i.test(raw)
    const match = suffix.exec(raw)
    const location = match ? raw.slice(0, match.index) : raw
    if (/[?#]/.test(location)) return
    const path = decodeURIComponent(fileUrl ? location.slice(7) : location)
      .replace(/^\/([a-z]:\/)/i, '$1').replaceAll('\\', '/').replace(/^\.\//, '')
    if (!path || path.startsWith('//') || /[\u0000-\u001f]/.test(path) || path.split('/').includes('..')) return
    const absolute = /^(?:\/|[a-z]:\/)/i.test(path)
    if (!absolute && (path.includes(':') || !/\.[^./]+$/.test(path))) return
    if (!match) return { path, absolute }
    const start = Number(match[1] ?? match[3])
    const end = Number(match[2] ?? start)
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) return
    return { path, absolute, sourceLines: { start, end } }
  } catch { return }
}

export type LocalFileLink = NonNullable<ReturnType<typeof localFileLink>>

// 仅改展示，点击仍从原始 href 解析目标。输出继续经过 MarkdownView 消毒。
export function decorateLocalLinks(html: string) {
  if (!html.includes('<a ')) return html
  const template = document.createElement('template')
  template.innerHTML = html
  for (const a of template.content.querySelectorAll('a[href]')) {
    const link = localFileLink(a.getAttribute('href')!)
    if (!link || a.querySelector('img')) continue
    const { path, sourceLines } = link
    const base = path.replace(/\/+$/, '').split('/').pop() || path
    const label = a.textContent?.trim() || base
    const title = sourceLines ? label.replace(suffix, '').trimEnd() : label
    const range = sourceLines ? ' L' + sourceLines.start + (sourceLines.end === sourceLines.start ? '' : '-L' + sourceLines.end) : ''
    a.classList.add(chatInlineLinkClass)
    a.setAttribute('title', path + range)
    a.innerHTML = chatInlineFileIcon(path)
    const shortened = title.replaceAll('\\', '/').replace(/\/+$/, '') === base || title.replaceAll('\\', '/').replace(/\/+$/, '').endsWith('/' + base)
    a.append((shortened ? base : title || base) + range)
  }
  return template.innerHTML
}
