import { Lexer, Marked, type Token } from 'marked'
import { escapeHtml } from '@/utils/escapeHtml'

export function smartUrlTarget(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096 || !/^https?:\/\//i.test(value)) return null
  try {
    const url = new URL(value)
    return !url.username && !url.password ? { tag: 'a' as const, attrs: ` href="${escapeHtml(url.href)}"` } : null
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

function fragment(token: Token): string {
  switch (token.type) {
    case 'strong':
    case 'em':
    case 'del':
      return `<${token.type}>${token.tokens?.map(fragment).join('') ?? escapeHtml(token.text)}</${token.type}>`
    case 'codespan': return `<code>${escapeHtml(token.text)}</code>`
    case 'smartMark': return `<mark>${escapeHtml(token.text)}</mark>`
    case 'link': {
      const target = token.raw.startsWith('[') && smartUrlTarget(token.href)
      const label = token.tokens?.map(fragment).join('') ?? escapeHtml(token.text)
      return target ? `<a${target.attrs}>${label}</a>` : label
    }
    case 'text':
    case 'escape': return escapeHtml(token.text)
    default: return escapeHtml(token.raw)
  }
}

export function renderSmartInline(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000) throw new Error()
  return new Lexer(inline.defaults).inlineTokens(value.trim()).map(fragment).join('')
}
