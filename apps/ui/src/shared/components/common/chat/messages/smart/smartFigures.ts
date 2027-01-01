import { escapeHtml } from '@/utils/escapeHtml'
import { colorAttribute } from './smartColors'
import { smartHeading } from './smartPresentation'
import { checkCount } from './smartValidation'
import type { SmartNode } from './smartTree'

type FigureNode = Extract<SmartNode, { type:'ring'|'sparkline'|'table' }>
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
  if (node.type === 'sparkline') {
    const values = node.values as number[]
    const labels = node.labels as string[] | undefined
    const min = Math.min(0, ...values), max = Math.max(0, ...values)
    const last = values.length - 1
    const y = (v:number) => max === min ? 32 : 59 - 54 * (v-min)/(max-min)
    const points = values.map((v,i) => `${4+240*i/last},${y(v)}`).join(' ')
    const desc = values.map((v,i) => escapeHtml(labels?.[i] ?? '') + ' ' + v + unit).join(', ')
    return `<div class="smart-spark"${color}><strong>${values[last]}${unit}</strong>
      <svg viewBox="0 0 248 64" role="img" aria-label="${desc}">
        <polygon points="4,${y(0)} ${points} 244,${y(0)}" fill="currentColor" opacity=".12"/>
        <polyline points="${points}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/>
        <circle cx="244" cy="${y(values[last]!)}" r="4" fill="currentColor"/>
      </svg>${labels ? `<small>${escapeHtml(labels[0]!)}<span>${escapeHtml(labels[last]!)}</span></small>` : ''}</div>`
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
