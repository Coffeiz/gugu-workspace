import { PhGlobe, PhGithubLogo, PhFolderSimple } from '@phosphor-icons/vue'
import { escapeHtml } from '@/utils/escapeHtml'
import { fileListIcon } from '@/utils/fileTypes'
import { renderCardIcon } from './cards/chatObjectCards'

export const chatInlineLinkClass = 'chat-inline-link'

export function chatInlineFileIcon(path: string) {
  const name = path.split(/[\\/]/).at(-1) ?? ''
  const extension = /\.([a-z\d]+)(?=$|[#?:])/i.exec(name)?.[1]
  return iconMarkup(path.endsWith('/') ? PhFolderSimple : fileListIcon(extension))
}

function iconMarkup(icon: Parameters<typeof renderCardIcon>[0]) {
  return `<span class="chat-inline-link-icon" aria-hidden="true">${renderCardIcon(icon)}</span>`
}

export function renderChatInlineLink(html: string, href: string, filePath?: string) {
  // 图片链接使用图片自身作为点击目标。
  if (/<img\b/i.test(html)) return html
  const icon = filePath !== undefined ? chatInlineFileIcon(filePath)
    : /^https?:\/\/(?:www\.)?github\.com(?:[/?#]|$)/i.test(href) ? iconMarkup(PhGithubLogo)
      : /^https?:\/\//i.test(href) ? iconMarkup(PhGlobe) : ''
  if (!icon) return html
  const destination = escapeHtml(filePath || href)
  return html.replace(/^<a(\s[^>]*>)/, (_tag, attributes: string) => {
    const titled = /\stitle="([^"]*)"/.exec(attributes)
    const title = titled?.[1] && titled[1] !== destination ? destination + '&#10;' + titled[1] : destination
    return `<a class="${chatInlineLinkClass}" title="${title}"${attributes.replace(/\stitle="[^"]*"/, '')}${icon}`
  })
}

/** 保留行号和 URL 片段，将文件 URI 展示成易读路径。 */
export function chatFileDestination(href: string) {
  const path = href.replace(/^file:\/\/(?=\/)/i, '').replace(/^\/([a-z]:\/)/i, '$1')
  try { return decodeURI(path) } catch { return path }
}
