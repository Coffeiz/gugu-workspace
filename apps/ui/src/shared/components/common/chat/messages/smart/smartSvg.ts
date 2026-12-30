import { parseChatSvg } from '@/utils/chart/chatSvg'
import { smartPaint } from './smartColors'

// 首次解析在 DSL 行级诊断中执行。预览、复制及下载时重新从安全树生成当前主题的独立图片。
export function parseSmartSvg(source:string, style?:CSSStyleDeclaration) {
  if (!/^<svg(?=\s|>)/.test(source) || source.includes('<?')) return null
  const svg = parseChatSvg(source, false, true)
  if (!svg) return null
  const box = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
  if (!box || box.length !== 4 || !box.every(Number.isFinite) || box[2]! <= 0 || box[3]! <= 0) return null
  for (const node of [svg, ...svg.querySelectorAll('*')]) {
    for (const {name,value} of node.attributes) {
      if (!value.trim().startsWith('token:')) continue
      if (!['fill','stroke','color','stop-color'].includes(name)) return null
      const paint = smartPaint(value.trim().slice(6), style)
      if (!paint) return null
      if (style) node.setAttribute(name,paint)
    }
  }
  return svg
}
