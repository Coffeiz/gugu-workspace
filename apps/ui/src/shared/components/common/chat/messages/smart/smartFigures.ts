import { escapeHtml } from '@/utils/escapeHtml'
import { colorAttribute } from './smartColors'
import { smartHeading } from './smartPresentation'
import { checkCount } from './smartValidation'
import type { SmartNode } from './smartTree'

type FigureNode = Extract<SmartNode, { type:'ring'|'table' }>
export function renderFigure(node:FigureNode) {
  const color = colorAttribute(node.color)
  const unit = escapeHtml(String(node.unit ?? ''))
  if (node.type === 'ring') {
    const value = Number(node.value)
    const max = Number(node.max ?? 100)
    const label = escapeHtml(String(node.label))
    const length = 88 * Math.PI
    return `<div class="smart-ring"${color} role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${value}">
      <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44"/>
        <circle cx="50" cy="50" r="44" opacity="${value === 0 ? 0 : 1}" stroke-dasharray="${value/max*length} ${length}" transform="rotate(-90 50 50)"/></svg>
      <div><strong>${value}${unit}</strong><small>${label}</small></div></div>`
  }
  const cols = node.columns as string[]
  checkCount(node.rows,'row',1,24)
  const numeric = cols.map((_, index) => node.rows!.every(row => typeof (row.values as unknown[])[index] === 'number'))
  const align = (index: number) => numeric[index] ? ' data-numeric' : ''
  const rows = node.rows.map(row => {
    const values = row.values as (number | string)[]
    return `<tr>${values.map((v,i)=>`<td${align(i)}>${escapeHtml(String(v))}</td>`).join('')}</tr>`
  })
  return `<div class="smart-table"><table>${smartHeading(node, 'caption')}<thead><tr>${cols.map((c,i)=>`<th scope="col"${align(i)}>${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
}
