import { normalizeMarkdownMathSource, prepareLatexCodeForMath } from '@/utils/chart/math'
import { sanitizeMarkdownPreviewHtml } from '@/utils/markdown'

// highlight.js 按需注册的语言
const LANG_LOADERS: Record<string, () => Promise<any>> = {
  javascript: () => import('highlight.js/lib/languages/javascript'),
  typescript: () => import('highlight.js/lib/languages/typescript'),
  css:        () => import('highlight.js/lib/languages/css'),
  xml:        () => import('highlight.js/lib/languages/xml'),
  python:     () => import('highlight.js/lib/languages/python'),
  yaml:       () => import('highlight.js/lib/languages/yaml'),
  bash:       () => import('highlight.js/lib/languages/bash'),
  json:       () => import('highlight.js/lib/languages/json'),
  scss:       () => import('highlight.js/lib/languages/scss'),
}

const LANG_ALIASES: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  py: 'python', yml: 'yaml', sh: 'bash', shell: 'bash', zsh: 'bash',
  html: 'xml', htm: 'xml', svg: 'xml',
}

const ICON_COPY = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`
const ICON_CHECK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`

export type MarkdownBlockLineRange = { start: number; end: number }

export function escHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

let hljs: any = null
// 用 `new Marked()` 建独立实例，避免覆写 GuguChat 聊天气泡共享的默认单例。
let tvMarked: any = null
let tvMarkedPlain: any = null

export async function renderTextViewerMarkdown(text: string): Promise<{ html: string; blockLines: MarkdownBlockLineRange[] }> {
  // 大文档中的大型代码块直接按纯文本显示，避免 highlight.js 在主线程扫描超长内容。
  const highlightDocument = text.length <= 512_000
  if (highlightDocument && !hljs) {
    const mod = await import('highlight.js/lib/core')
    hljs = mod.default
  }
  const languagesInDocument = highlightDocument
    ? new Set(
        [...text.matchAll(/^ {0,3}(?:`{3,}|~{3,})\s*([^\s`~]+)/gm)]
          .map(match => match[1].toLowerCase())
          .filter(language => language !== 'mermaid')
          .map(language => LANG_ALIASES[language] || language),
      )
    : new Set<string>()
  if (highlightDocument) {
    await Promise.all(
      [...languagesInDocument].map(async name => {
        const loader = LANG_LOADERS[name]
        if (!loader) return
        if (!hljs.getLanguage(name)) {
          const mod = await loader()
          hljs.registerLanguage(name, mod.default)
        }
      }),
    )
  }

  let renderer = highlightDocument ? tvMarked : tvMarkedPlain
  if (!renderer) {
    const { Marked, Renderer } = await import('marked')
    renderer = new Marked({
      renderer: {
        paragraph(token) {
          // 徽标间的单换行视为空格，保留正文和 Markdown 显式换行。
          const badge = (item: import('marked').Token | undefined) =>
            item?.type === 'link' && item.tokens?.length === 1 && item.tokens[0].type === 'image'
          const tokens = token.tokens.map((item, i, row) =>
            item.type === 'br' && item.raw === '\n' && badge(row[i - 1]) && badge(row[i + 1])
              ? { type: 'text' as const, raw: ' ', text: ' ' } : item)
          return Renderer.prototype.paragraph.call(this, { ...token, tokens })
        },
        code({ text, lang }) {
          if (String(lang || '').trim().toLowerCase() === 'mermaid') {
            return `<pre class="md-mermaid-source"><code>${escHtml(text)}</code></pre>`
          }
          if (/^(?:latex|tex)$/i.test(String(lang || '').trim())) {
            const escaped = escHtml(text)
            const math = escHtml(prepareLatexCodeForMath(text))
            return `<div class="md-math-block"><div class="md-math-result">${math}</div><pre class="md-mermaid-source-view md-math-source-view" hidden><code>${escaped}</code></pre></div>`
          }
          const validLang = highlightDocument && text.length <= 32_000 && lang && hljs?.getLanguage(lang) ? lang : null
          const body = validLang
            ? hljs.highlight(text, { language: validLang, ignoreIllegals: true }).value
            : escHtml(text)
          const badge = validLang
            ? `<span class="md-code-lang">${validLang}</span>`
            : ''
          const btn = `<button class="md-copy-btn" title="复制">
            <span class="md-copy-icon">${ICON_COPY}</span>
            <span class="md-check-icon">${ICON_CHECK}</span>
          </button>`
          return `<pre class="md-pre">${badge}${btn}<code>${body}</code></pre>`
        },
      },
      gfm: true,
      breaks: true,
      hooks: {
        processAllTokens(tokens) {
          // 只还原顶层正文之间的空行，列表、表格、代码块等仍由 Markdown 控制间距。
          for (const [i, token] of tokens.entries()) {
            if (token.type !== 'space' || tokens[i - 1]?.type !== 'paragraph' || tokens[i + 1]?.type !== 'paragraph') continue
            const lines = token.raw.replace(/[^\n]/g, '').slice(1)
            if (!lines) continue
            tokens[i] = {
              type: 'html', raw: token.raw, block: true, pre: false,
              text: `<div class="md-blank-lines" aria-hidden="true">${lines}</div>`,
            }
          }
          return tokens
        },
      },
    })
    if (highlightDocument) tvMarked = renderer
    else tvMarkedPlain = renderer
  }

  const normalized = normalizeMarkdownMathSource(text)
  const tokens = renderer.lexer(normalized)
  const blockLines: MarkdownBlockLineRange[] = []
  let lineCursor = 1
  for (const token of tokens) {
    const raw = String(token.raw ?? '')
    const totalNewlines = (raw.match(/\n/gu) ?? []).length
    if (token.type !== 'space') {
      const leadingNewlines = (raw.match(/^\n+/u)?.[0] ?? '').length
      const trimmed = raw.replace(/^\n+|\n+$/gu, '')
      const span = (trimmed.match(/\n/gu) ?? []).length
      const start = lineCursor + leadingNewlines
      blockLines.push({ start, end: start + span })
    }
    lineCursor += totalNewlines
  }
  return {
    html: sanitizeMarkdownPreviewHtml(renderer.parse(normalized) as string),
    blockLines,
  }
}

export function clearMarkdownBlockHighlight(root: HTMLElement | null | undefined) {
  if (!root) return
  for (const el of root.querySelectorAll('.tv-source-target')) {
    el.classList.remove('tv-source-target', 'tv-source-target-start', 'tv-source-target-end')
  }
}

export function applyMarkdownBlockHighlight(
  root: HTMLElement | null | undefined,
  blockLines: readonly MarkdownBlockLineRange[],
  bodyStartLine: number,
  lines: { start: number; end: number } | undefined,
) {
  clearMarkdownBlockHighlight(root)
  if (!root || !lines || !blockLines.length) return
  const baseLine = bodyStartLine || 1
  const blocks = [...root.children].filter(
    el => !el.classList.contains('md-frontmatter') && !el.classList.contains('md-blank-lines'),
  )
  const matched: Element[] = []
  for (let i = 0; i < Math.min(blocks.length, blockLines.length); i++) {
    const range = blockLines[i]!
    const start = baseLine + range.start - 1
    const end = baseLine + range.end - 1
    if (end >= lines.start && start <= lines.end) matched.push(blocks[i]!)
  }
  if (!matched.length) {
    let fallbackIndex = -1
    for (let i = 0; i < Math.min(blocks.length, blockLines.length); i++) {
      const start = baseLine + blockLines[i]!.start - 1
      if (start <= lines.start) fallbackIndex = i
    }
    if (fallbackIndex >= 0) matched.push(blocks[fallbackIndex]!)
  }
  for (let i = 0; i < matched.length; i++) {
    const el = matched[i]!
    el.classList.add('tv-source-target')
    if (i === 0) el.classList.add('tv-source-target-start')
    if (i === matched.length - 1) el.classList.add('tv-source-target-end')
  }
  if (matched[0]) matched[0].scrollIntoView({ block: 'center', behavior: 'instant' })
}

export function makeTasksInteractiveHtml(html: string, enabled: boolean) {
  if (!enabled) return html
  let i = 0
  return html.replace(/<input\b[^>]*?type="checkbox"[^>]*?>/gi, tag =>
    tag.replace(/\sdisabled(="[^"]*")?/i, '').replace(/^<input/i, `<input data-task="${i++}"`))
}

const TASK_RE = /^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\]/

export function toggleTaskLine(rawText: string, bodyStartLine: number, idx: number, checked: boolean): string | null {
  const lines = rawText.split('\n')
  let n = -1
  let hit = -1
  for (let li = bodyStartLine; li < lines.length; li++) {
    if (TASK_RE.test(lines[li]) && ++n === idx) { hit = li; break }
  }
  if (hit < 0) return null
  lines[hit] = lines[hit].replace(/\[[ xX]\]/, checked ? '[x]' : '[ ]')
  return lines.join('\n')
}

export async function copyCodeToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch { /* 非安全上下文或权限拒绝时尝试兼容复制 */ }
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.setAttribute('aria-hidden', 'true')
  textarea.style.cssText = 'position:fixed;top:-9999px;left:0;opacity:0'
  document.body.appendChild(textarea)
  try {
    textarea.focus()
    textarea.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea.remove()
  }
}
