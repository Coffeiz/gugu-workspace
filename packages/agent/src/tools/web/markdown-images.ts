import { parser } from '@lezer/markdown'
import { remoteMarkdownImage } from '../../shared/markdown-image.js'

/** 只替换语法树中的图片目标。保留示例代码、普通链接和被链接共用的引用定义。 */
export function resolveMarkdownImages(text: string, source: string, mime: string, limit: number): string {
  if (!text.includes('![') || !remoteMarkdownImage(source)) return text
  if (!['text/markdown', 'text/x-markdown'].includes(mime)
    && !((!mime || mime === 'text/plain' || mime === 'application/octet-stream')
      && /\.(?:md|markdown|mdown)$/iu.test(new URL(source).pathname))) return text

  // 仅解析工具可见窗口，限制恶意文档放大和解析开销。
  const body = text.slice(0, limit)
  const tree = parser.parse(body)
  const definitions = new Map<string, string>()
  const label = (raw: string) => raw.trim().replace(/\s+/gu, ' ').toLowerCase()
  tree.iterate({ enter(ref) {
    if (ref.name !== 'LinkReference') return
    const key = ref.node.getChild('LinkLabel')
    const url = ref.node.getChild('URL')
    if (!key || !url || (url.to === limit && text.length > limit)) return
    const id = label(body.slice(key.from + 1, key.to - 1))
    if (!definitions.has(id)) definitions.set(id, body.slice(url.from, url.to))
  } })
  let offset = 0
  let result = ''
  tree.iterate({ enter(ref) {
    if (ref.name !== 'Image') return
    if (result.length >= limit || ref.from < offset) return false
    const target = ref.node.getChild('URL')
    const key = ref.node.getChild('LinkLabel')
    const end = ref.node.getChildren('LinkMark')[1]?.to
    if (!end) return false
    const id = key && key.to > key.from + 2 ? body.slice(key.from + 1, key.to - 1) : body.slice(ref.from + 2, end - 1)
    const raw = target ? body.slice(target.from, target.to) : definitions.get(label(id))
    if (!raw) return false
    const href = remoteMarkdownImage(raw.replace(/^<|>$/gu, ''), source)
    if (!href) return false
    const safe = href.replaceAll('(', '%28').replaceAll(')', '%29')
    result += body.slice(offset, target?.from ?? end) + (target ? safe : '(' + safe + ')')
    offset = target?.to ?? ref.to
    return false
  } })
  return result + text.slice(offset)
}
