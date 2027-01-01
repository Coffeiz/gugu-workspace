import { sanitizeChatHtml } from '@/utils/markdown'

export interface ChatSource {
  url: string
  site: string
  title: string
  summary: string
  date: string
  icon?: string
  needsSiteName?: boolean
}

function sourceIcon(url: URL) {
  const { hostname, port } = url
  if (port || !/\.[a-z][a-z0-9-]*$/i.test(hostname) || /\.(local|localhost|internal|lan|home|test|invalid|example)$/i.test(hostname)) return
  return `https://icons.duckduckgo.com/ip3/${encodeURIComponent(hostname)}.ico`
}

function sourceUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > 4096) return
  try {
    const url = new URL(value)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url
  } catch { /* 忽略无效来源地址 */ }
}

function field(row: Record<string, unknown>, keys: string[], limit: number) {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, limit)
  }
  return ''
}

function sourceSite(row: Record<string, unknown>, url: URL) {
  const hostname = url.hostname.replace(/^www\./, '').replace(/\.$/, '')
  const publisher = row.publisher
  const publisherName = publisher && typeof publisher === 'object' && !Array.isArray(publisher)
    ? field(publisher as Record<string, unknown>, ['name'], 60)
    : field(row, ['publisher'], 60)
  const name = field(row, ['site_name', 'siteName', 'og:site_name', 'source_name'], 60) ||
    publisherName || field(row, ['website', 'media'], 60)
  if (name && !sourceUrl(name) && !/^[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(name))
    return { site: name }
  return { site: hostname, needsSiteName: true }
}

export function readChatSources(result: unknown): ChatSource[] {
  if (typeof result === 'string' && result.length <= 128_000) {
    try { result = JSON.parse(result) } catch { return [] }
  }
  const sources = new Map<string, ChatSource>()
  function visit(value: unknown, depth: number) {
    if (depth > 8 || sources.size >= 40 || !value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      value.slice(0, 40).forEach(item => visit(item, depth + 1))
      return
    }
    const row = value as Record<string, unknown>
    const url = sourceUrl(field(row, ['url', 'link', 'source_url', 'detail_url'], 4097))
    const title = field(row, ['title', 'headline', 'page_title', 'name'], 200)
    const summary = field(row, ['snippet', 'content', 'description', 'summary', 'abstract'], 400)
    if (url && (title || summary) && !sources.has(url.href)) {
      sources.set(url.href, {
        url: url.href, title, summary,
        ...sourceSite(row, url),
        date: field(row, ['published_date', 'publishedDate', 'publish_date', 'published_at', 'date'], 40),
        icon: sourceIcon(url),
      })
    }
    Object.values(row).slice(0, 40).forEach(item => visit(item, depth + 1))
  }
  visit(result, 0)
  return [...sources.values()]
}

const chatSourceLabel = /^\s*(?:(?:以下(?:是|为)|下列(?:是|为))\s*)?(?:(?:本次新增)?(?:主要|参考|数据|信息|引用|一手)?来源(?:\s*(?:与|及|和)\s*(?:不确定性|口径)(?:说明)?)?|出处|参考(?:链接|资料|文献)|References?|(?:Data\s+)?Sources?)(?:\s*[（(][^\n（）()]{1,80}[）)])?\s*(?:[:：]|$)/iu

const noteStart = /^\s*\[\^(\d{1,6})\][:：]\s*/u
const rowClass = 'chat-source-line'

// 只用于判断外观。保留路径、片段和业务参数，绝不使用归一化结果取摘要或改写跳转地址。
function citationKey(url: URL) {
  const copy = new URL(url.href)
  for (const name of Array.from(copy.searchParams.keys())) {
    if (/^(?:utm_(?:source|medium|campaign|term|content|id)|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i.test(name))
      copy.searchParams.delete(name)
  }
  copy.searchParams.sort()
  return copy.href
}

const sourceSeparator = /^[\s、,，·•|｜/;；]*$/u
const headingOnly = (text: string) => chatSourceLabel.test(text) && !text.replace(chatSourceLabel, '').trim()

function isAction(anchor: Element) {
  return anchor.matches('[download], [role="button"]') ||
    /^(?:下载(?:文件|附件|报告|原文|客户端)?|登录|注册|导航|首页|下一页|上一页|返回首页|打开应用|download|log in|sign in|sign up|next|previous)(?:$|\s)/iu.test(anchor.textContent?.trim() ?? '')
}

function continuesCitation(before: string, citing: boolean) {
  if (citing && sourceSeparator.test(before)) return true
  return headingOnly(before.split(/[。！？!?；;\n]|\.\s+/u).at(-1)?.trim() ?? '')
}

function styleSourceRow(paragraph: Element, row: Node[], count: number) {
  if (count === 1) paragraph.classList.add(rowClass)
  else {
    const span = document.createElement('span')
    span.className = rowClass
    paragraph.insertBefore(span, row[0]!)
    span.append(...row)
  }
}

// 按视觉行扫描。独立来源标题可以跨 br 或段落，普通语句、导航、控件和新分区终止继承。
function markSourceLines(root: HTMLElement, known: (url: URL) => boolean) {
  const links = new Set<Element>()
  for (const paragraph of root.querySelectorAll('p, li')) {
    if (paragraph.closest('pre, code, button, a, summary, .chat-smart-view')) continue
    if (paragraph.matches('li') && paragraph.querySelector('p,ul,ol')) continue
    const previous = paragraph.previousElementSibling
    let following = !!previous && paragraph.matches('p') &&
      previous.matches('p,h1,h2,h3,h4,h5,h6') && headingOnly(previous.textContent ?? '') && !previous.querySelector('a,code')
    if (!paragraph.querySelector('a[href]')) continue
    const rows: Node[][] = [[]]
    for (const node of paragraph.childNodes) {
      if (node.nodeName === 'BR') rows.push([])
      else rows.at(-1)!.push(node)
    }
    for (const row of rows) {
      if (!row.length) continue
      const anchors: Element[] = []
      const gaps = ['']
      function read(node: Node) {
        if (node instanceof Element && node.matches('a[href]')) {
          anchors.push(node)
          gaps.push('')
        } else if (node instanceof Element && node.matches('strong,b,em,i,span,small,del')) {
          node.childNodes.forEach(read)
        } else gaps[gaps.length - 1] += node instanceof Text ? node.data : '\uFFFC'
      }
      row.forEach(read)
      const prefix = gaps[0]!
      const explicit = headingOnly(prefix)
      if (!anchors.length) {
        if (!prefix.trim()) continue
        following = headingOnly(prefix)
        if (following) styleSourceRow(paragraph, row, rows.length)
        continue
      }
      const urls = anchors.map(a => isAction(a) || a.querySelector('img') ? undefined : sourceUrl(a.getAttribute('href')))
      const plainRow = gaps.every(part => sourceSeparator.test(part))
      // 无标题时，仅允许纯链接行中由明确分隔符连接、含本轮已知来源的一组链接互相补位。
      const adjacent = plainRow && anchors.length > 1 && gaps.slice(1, -1).every(part => !!part.trim())
        && urls.every(Boolean) && urls.some(url => url && known(url))
      let citing = (following && plainRow) || adjacent
      for (const [index, anchor] of anchors.entries()) {
        citing = !!urls[index] && (continuesCitation(gaps[index]!, citing) ||
          (index === 0 && chatSourceLabel.test(prefix) && !/[。！？!?；;]/u.test(prefix)))
        if (citing) links.add(anchor)
      }
      following = (explicit || following) && anchors.every(a => links.has(a)) && sourceSeparator.test(gaps.at(-1)!)
      if (following || adjacent) styleSourceRow(paragraph, row, rows.length)
    }
  }
  return links
}

// 来源可出现在说明末尾。只延续到分隔符连接的下一条链接，正文和其他字段重新判定。
function smartSourceLinks(root: HTMLElement) {
  const links = new Set<Element>()
  for (const field of root.querySelectorAll('.chat-smart-view .smart-rich')) {
    let citing = false
    const range = document.createRange()
    range.selectNodeContents(field)
    for (const anchor of field.querySelectorAll('a[href]')) {
      range.setEndBefore(anchor)
      const prefix = range.toString()
      range.setStartAfter(anchor)
      citing = !isAction(anchor) && !!sourceUrl(anchor.getAttribute('href')) && continuesCitation(prefix, citing)
      if (citing) links.add(anchor)
    }
  }
  return links
}

// 只格式化同一回复内唯一且被引用的数字注释，保留原位内容，不生成跨消息锚点。
function markFootnotes(root: HTMLElement) {
  const view = root.closest('.chat-smart-view')
  const notes = new Map<string, Text | null>()
  const refs: Text[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!node.data.includes('[^') || node.parentElement?.closest('code,pre,a,button,summary') || node.parentElement?.closest('.chat-smart-view') !== view) continue
    const id = noteStart.exec(node.data)?.[1]
    if (id && node.parentElement?.matches('p,li,.smart-rich,.chat-smart-list-detail,.chat-smart-text > span') && (!node.previousSibling || node.previousSibling.nodeName === 'BR')) {
      if (node.data.replace(noteStart, '').trim() || (node.nextSibling && node.nextSibling.nodeName !== 'BR')) {
        notes.set(id, notes.has(id) ? null : node)
      }
    } else refs.push(node)
  }
  const used = new Set<string>()
  function number(id: string) {
    const badge = document.createElement('sup')
    badge.className = 'chat-note-number'
    badge.textContent = id
    return badge
  }
  for (const ref of refs) {
    let offset = 0
    const parts: Node[] = []
    for (const match of ref.data.matchAll(/\[\^(\d{1,6})\]/gu)) {
      const id = match[1]!
      if (!notes.get(id)) continue
      used.add(id)
      parts.push(document.createTextNode(ref.data.slice(offset, match.index)), number(id))
      offset = match.index + match[0].length
    }
    if (offset) ref.replaceWith(...parts, document.createTextNode(ref.data.slice(offset)))
  }
  for (const id of used) {
    const node = notes.get(id)!
    node.data = node.data.replace(noteStart, ' ')
    node.before(number(id))
    if (!node.parentElement?.querySelector('br')) node.parentElement?.classList.add('chat-note')
  }
}

function citationBrackets(anchor: Element) {
  const before = anchor.previousSibling
  const after = anchor.nextSibling
  if (!(before instanceof Text && after instanceof Text)) return
  const open = before.data.trimEnd().slice(-1)
  const close = after.data.trimStart()[0]
  if ((open === '（' && close === '）') || (open === '(' && close === ')') ||
    (open === '[' && close === ']') || (open === '【' && close === '】')) return { before, after }
}

export function decorateChatSources(html: string, sources: readonly ChatSource[], { streamingSmart = false } = {}) {
  const groups: ChatSource[][] = []
  const root = document.createElement('div')
  root.innerHTML = sanitizeChatHtml(html)
  for (const element of root.querySelectorAll('[data-chat-source], .chat-source-pill')) {
    element.removeAttribute('data-chat-source')
    element.classList.remove('chat-source-pill')
  }
  for (const el of root.querySelectorAll('.chat-source-line,.chat-note,.chat-note-number')) {
    el.classList.remove(rowClass, 'chat-note', 'chat-note-number')
  }
  if (html.includes('[^')) {
    if (!streamingSmart) markFootnotes(root)
    for (const view of root.querySelectorAll<HTMLElement>('.chat-smart-view')) markFootnotes(view)
  }
  const smartSources = smartSourceLinks(root)
  const byUrl = new Map<string, ChatSource>()
  const keys = new Set<string>()
  for (const source of sources) {
    const url = sourceUrl(source.url)
    if (!url) continue
    byUrl.set(url.href, source)
    keys.add(citationKey(url))
  }
  const known = (url: URL) => byUrl.has(url.href) || (keys.size > 0 && keys.has(citationKey(url)))
  const proseSources = streamingSmart ? new Set<Element>() : markSourceLines(root, known)
  const sourceBlocks = new Set<Element>()
  for (const label of streamingSmart ? [] : root.querySelectorAll('p, h1, h2, h3, h4, h5, h6')) {
    const next = label.nextElementSibling
    if (next?.matches('ul, ol') && !label.querySelector('a,code') && headingOnly(label.textContent ?? '')) sourceBlocks.add(next)
  }
  function withLinkTitle(source: ChatSource, anchor: Element): ChatSource {
    const label = (anchor.textContent ?? '').trim()
    const title = source.title
    const hostname = new URL(source.url).hostname
    const meaningful = (value: string) => value && value !== source.site &&
      value.replace(/^www\./i, '').toLowerCase() !== hostname.replace(/^www\./i, '') && !sourceUrl(value)
    if (meaningful(title)) return source
    return { ...source, title: meaningful(label) ? label : '' }
  }
  function inSourceColumn(anchor: Element) {
    const cell = anchor.closest<HTMLTableCellElement>('td')
    const table = cell?.closest('table')
    const header = cell && table?.tHead?.rows[0]?.cells[cell.cellIndex]
    return Boolean(header && /^(?:出处|(?:(?:参考|数据|信息|引用)\s*)?来源|(?:data\s+)?sources?|references?)[:：]?$/iu
      .test(header.textContent?.trim() ?? ''))
  }

  function linkSource(url: URL): ChatSource {
    return byUrl.get(url.href) ?? { url: url.href, site: url.hostname, title: '', summary: '', date: '', icon: sourceIcon(url) }
  }
  function match(anchor: Element | null) {
    if (anchor?.tagName !== 'A' || anchor.closest('pre, code, button, summary') || anchor.querySelector('img') || isAction(anchor)) return
    const url = sourceUrl(anchor.getAttribute('href'))
    if (!url) return
    const inSourceParagraph = smartSources.has(anchor) || proseSources.has(anchor) || anchor.closest('.chat-note')
    if (anchor.closest('.chat-smart-view') && !inSourceParagraph && !inSourceColumn(anchor)) return
    if (inSourceParagraph || known(url)) return linkSource(url)
    const paragraph = anchor.closest('p, li')
    const list = anchor.closest('ul, ol')
    const inSourceBlock = list && sourceBlocks.has(list)
    const attribution = anchor.closest('blockquote')
      && anchor.previousSibling?.nodeType === Node.TEXT_NODE
      && /(?:^|\n)\s*(?:——|—|–|--|[-–—]{2,})\s*$/u.test(anchor.previousSibling.textContent ?? '')
    const parentheticalCitation = paragraph && citationBrackets(anchor)
    if (!inSourceBlock && !inSourceColumn(anchor)
      && !attribution && !parentheticalCitation) return
    return linkSource(url)
  }
  const selector = streamingSmart ? '.chat-smart-view a[href]' : 'a[href]'
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>(selector)) {
    if (!root.contains(anchor)) continue
    const matched = match(anchor)
    if (!matched) continue
    const brackets = citationBrackets(anchor)
    if (brackets) {
      brackets.before.data = brackets.before.data.trimEnd().slice(0, -1)
      brackets.after.data = brackets.after.data.trimStart().slice(1)
    }
    anchor.classList.remove('chat-inline-link')
    const first = withLinkTitle(matched, anchor)
    const group = [first]
    let sibling = anchor.nextSibling
    while (sibling) {
      const separator = sibling.nodeType === Node.TEXT_NODE && !sibling.textContent?.trim() ? sibling : null
      const candidate = (separator ? separator.nextSibling : sibling) as Element | null
      const source = match(candidate)
      if (!source || !candidate) break
      if (!group.some(item => item.url === source.url)) group.push(withLinkTitle(source, candidate))
      sibling = candidate.nextSibling
      candidate.remove()
      separator?.parentNode?.removeChild(separator)
    }
    anchor.dataset.chatSource = String(groups.push(group) - 1)
    anchor.classList.add('chat-source-pill')
    const label = document.createElement('span')
    label.className = 'chat-source-title'
    const linkLabel = anchor.textContent?.trim()
    if (linkLabel && !sourceUrl(linkLabel)) label.textContent = linkLabel
    else {
      label.classList.add('is-site-name')
      label.textContent = first.site
    }
    const icon = document.createElement('span')
    icon.className = 'chat-source-icon'
    icon.setAttribute('aria-hidden', 'true')
    if (first.icon && !streamingSmart) {
      const image = document.createElement('img')
      image.alt = ''
      image.loading = 'lazy'
      image.decoding = 'async'
      image.referrerPolicy = 'no-referrer'
      image.src = first.icon
      icon.append(image)
    }
    anchor.replaceChildren(icon, label)
    if (group.length > 1) {
      const count = document.createElement('span')
      count.className = 'chat-source-count'
      count.textContent = ` +${group.length - 1}`
      anchor.append(count)
    }
    if (group.length > 1) anchor.setAttribute('aria-haspopup', 'dialog')
  }
  if (streamingSmart) return { html: root.innerHTML, groups }
  // 普通链接只绑定预览，不折叠、不改变导航。动作组件不属于富文本。
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>('.chat-smart-view .smart-rich a[href]:not([data-chat-source])')) {
    if (anchor.closest('pre, code, button, summary') || anchor.querySelector('img')) continue
    const url = sourceUrl(anchor.getAttribute('href'))
    if (!url) continue
    const source = linkSource(url)
    anchor.dataset.chatSource = String(groups.push([withLinkTitle(source, anchor)]) - 1)
  }
  return { html: root.innerHTML, groups }
}
