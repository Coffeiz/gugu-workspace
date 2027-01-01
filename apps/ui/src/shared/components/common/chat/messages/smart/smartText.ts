import { Lexer, Marked, type Token } from 'marked'
import { escapeHtml } from '@/utils/escapeHtml'

export function smartUrlTarget(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096 || !/^https?:\/\/[^/\\\s?#]/i.test(value) || /[\\\u0000-\u001f\u007f]/.test(value)) return null
  try {
    const url = new URL(value)
    return !url.username && !url.password && url.href.length <= 4096 ? { tag: 'a' as const, attrs: ` href="${escapeHtml(url.href)}"` } : null
  } catch {
    return null
  }
}

// 隔离聊天正文的扩展，仅使用行内分词。所有标签与属性均由下方白名单生成。
const inline = new Marked({
  gfm: true,
  extensions: [{
    name: 'smartMark', level: 'inline',
    start: src => src.indexOf('=='),
    tokenizer(src) {
      const match = /^==([^=\n]+)==/.exec(src)
      if (match) return { type: 'smartMark', raw: match[0], text: match[1] }
    },
  }],
})

export type RichText = (value: unknown, field: string, limit: number, owner?: object, interactive?: boolean) => string

// 只统计实际展示的文字。链接目标不占正文额度，也不会被拼进提示或属性。
export function renderSmartInline(value: string, links: boolean) {
  let plain = ''
  function literal(text: string) {
    plain += text
    return escapeHtml(text)
  }
  function fragment(token: Token, allowLink: boolean, depth: number): string {
    if (depth > 24) return literal(token.raw)
    switch (token.type) {
      case 'strong':
      case 'em':
      case 'del': {
        const body = token.tokens?.map(t => fragment(t, allowLink, depth + 1)).join('') ?? literal(token.text)
        return `<${token.type}>${body}</${token.type}>`
      }
      case 'codespan': return `<code>${literal(token.text)}</code>`
      case 'smartMark': return `<mark>${literal(token.text)}</mark>`
      case 'link': {
        const target = allowLink && token.raw.startsWith('[') && smartUrlTarget(token.href)
        const label = token.tokens?.map(t => fragment(t, false, depth + 1)).join('') ?? literal(token.text)
        return target && label ? `<a${target.attrs}>${label}</a>` : label
      }
      case 'text':
      case 'escape': return literal(token.text)
      default: return literal(token.raw)
    }
  }
  const html = new Lexer(inline.defaults).inlineTokens(value).map(t => fragment(t, links, 0)).join('')
  return { html, length: Array.from(plain).length, plain }
}

// 属性只接收可见文字，不能复用含标签的 HTML。
export function accessibleLabel(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new Error()
  return escapeHtml(renderSmartInline(value.trim(), false).plain)
}
