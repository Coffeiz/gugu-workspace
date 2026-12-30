import type { TokenizerAndRendererExtension } from 'marked'
import { escapeHtml } from '@/utils/escapeHtml'

// 源码作为纯文本穿过 Markdown 和聊天消毒层，绝不将模型的 SVG 挂进页面。
export function svgSlot(source: string) {
  return `<span class="md-svg-slot"><code hidden>${escapeHtml(source)}</code><span></span></span>`
}

export function svgExtension(level: 'block' | 'inline'): TokenizerAndRendererExtension {
  return {
    name: `chatSvg${level}`, level,
    start: text => text.search(level === 'block' ? /^ {0,3}<svg(?=[\s>])/im : /<svg(?=[\s>])/i),
    tokenizer(text) {
      if (!/^ {0,3}<svg(?=[\s>])/i.test(text)) return
      let depth = 0
      let end = text.length
      for (const match of text.matchAll(/<!--[^]*?-->|<\/?svg\b[^>]*>/gi)) {
        if (match[0].startsWith('<!--')) continue
        if (match[0].startsWith('</')) depth--
        else if (!match[0].endsWith('/>')) depth++
        if (!depth) { end = match.index + match[0].length; break }
      }
      return { type: `chatSvg${level}`, raw: text.slice(0, end) }
    },
    renderer: token => svgSlot(token.raw.trim()),
  }
}

const tags = new Set('svg g defs title desc path circle rect ellipse line polyline polygon text tspan linearGradient radialGradient stop clipPath mask marker pattern'.split(' '))
const attributes = new Set(('id viewBox preserveAspectRatio width height x y x1 y1 x2 y2 dx dy cx cy r rx ry fx fy fr d points transform pathLength ' +
  'fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity opacity color ' +
  'font-family font-size font-weight font-style text-anchor dominant-baseline alignment-baseline letter-spacing textLength lengthAdjust ' +
  'gradientUnits gradientTransform spreadMethod offset stop-color stop-opacity clip-path clip-rule clipPathUnits mask maskUnits maskContentUnits ' +
  'marker-start marker-mid marker-end markerWidth markerHeight markerUnits refX refY orient patternUnits patternContentUnits patternTransform vector-effect paint-order').split(' '))
const namespace = 'http://www.w3.org/2000/svg'

// 流式只截取最后一个完整标签，补齐容器用于临时预览。终态始终严格解析原文。
function previewPrefix(source: string) {
  const stack: string[] = []
  let end = 0
  for (const match of source.matchAll(/<!--[^]*?-->|<(\/?)([\w:-]+)\b[^<>]*>/g)) {
    if (!match[2]) continue
    if (match[1]) {
      if (stack.pop() !== match[2]) return ''
    } else if (!match[0].endsWith('/>')) stack.push(match[2])
    if (stack.length > 64) return ''
    end = match.index + match[0].length
  }
  return source.slice(0, end) + stack.reverse().map(tag => `</${tag}>`).join('')
}

// 仅重建静态图形和本图内的渐变等引用。排除脚本、样式表、事件、外部资源和嵌套 HTML。
export function parseChatSvg(source: string, partial = false, strict = false): SVGSVGElement | null {
  if (source.length > 1_000_000 || /<!DOCTYPE|<!ENTITY/i.test(source)) return null
  const xml = (partial ? previewPrefix(source) : source).trim()
  if (!xml) return null
  const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
  if (doc.documentElement.tagName !== 'svg' || doc.querySelector('parsererror')) return null
  let count = 0
  function copy(element: Element, depth: number): SVGElement | null {
    if (depth > 64 || ++count > 5000 || !tags.has(element.tagName)) return null
    const node = document.createElementNS(namespace, element.tagName)
    for (const { name, value } of element.attributes) {
      // 组合视图须局部报错，避免丢掉外链或事件后仍显示为有效组件。
      if (name === 'xmlns' && value === namespace) continue
      if (!attributes.has(name) || /[\\/*]|[\u0000-\u0008\u000b\u000e-\u001f]/.test(value)
          || (/url\s*\(/i.test(value) && !/^url\(#[\w.:-]+\)$/.test(value))) {
        if (strict) return null
        continue
      }
      node.setAttribute(name, value)
    }
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) node.append(child.textContent ?? '')
      if (child.nodeType !== Node.ELEMENT_NODE) continue
      const safe = copy(child as Element, depth + 1)
      if (!safe) return null
      node.append(safe)
    }
    return node
  }
  return copy(doc.documentElement, 0) as SVGSVGElement | null
}
