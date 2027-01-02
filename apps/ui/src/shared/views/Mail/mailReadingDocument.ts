import { sanitizeHtml } from '@/utils/markdown'

export function mailReadingDocument(html: string, theme: 'light' | 'dark'): string {
  const body = document.createElement('template')
  body.innerHTML = sanitizeHtml(html)
  for (const image of body.content.querySelectorAll('img')) {
    if (!/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(image.getAttribute('src') ?? '')) image.remove()
  }
  for (const link of body.content.querySelectorAll('[href]')) {
    const href = link.getAttribute('href') ?? ''
    const url = /^https?:\/\//i.test(href) && !/[\p{Cc}\p{Cf}]/u.test(href) ? URL.parse(href) : null
    link.removeAttribute('ping')
    if (link.tagName !== 'A' || !url || url.username || url.password) {
      link.removeAttribute('href')
      continue
    }
    link.setAttribute('href', url.href)
    link.setAttribute('target', '_blank')
    link.setAttribute('rel', 'noopener noreferrer')
    link.removeAttribute('download')
  }
  // Markdown 邮件也有 HTML 部分。无自定义排版时跟随宿主配色，保留模板原有的浅色画布。
  const styled = body.content.querySelector('style, [style], [bgcolor], [data-mail-background], table, img, center')
  const scheme = styled ? 'light' : theme
  const presentation = styled
    ? 'html{color:#1c1e21;background:white}'
    : `html{color:CanvasText;background:transparent}
       body{padding:var(--page-content-inset);font-size:var(--font-size-md);line-height:1.65}
       body>:first-child{margin-block-start:0}body>:last-child{margin-block-end:0}
       p,ul,ol,blockquote,pre{margin-block:0.8em}ul,ol{padding-inline-start:1.6em}`
  // 隔离文档无法继承宿主 CSS 变量，复制阅读所需的尺寸令牌。
  const tokens = getComputedStyle(document.documentElement)
  return `<!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="referrer" content="no-referrer"><meta name="color-scheme" content="${scheme}">
    <style>
      html{color-scheme:${scheme};--page-content-inset:${tokens.getPropertyValue('--page-content-inset')};--font-size-md:${tokens.getPropertyValue('--font-size-md')}}
      body{box-sizing:border-box;margin:0;font-family:system-ui;overflow-wrap:anywhere}
      :where(table){max-width:100%}:where(img){max-width:100vw}:where(img:not([height])){height:auto}pre{white-space:pre-wrap}
      ${presentation}
    </style></head><body>${body.innerHTML}</body></html>`
}
