import { h, render, type Component } from 'vue'
const cardIconMarkup = new Map<Component, string>()

export function renderCardIcon(icon: Component) {
  if (typeof document === 'undefined') return ''
  const cached = cardIconMarkup.get(icon)
  if (cached !== undefined) return cached
  const host = document.createElement('span')
  render(h(icon, { size: '22' }), host)
  const svg = host.querySelector('svg')?.outerHTML ?? ''
  render(null, host)
  cardIconMarkup.set(icon, svg)
  return svg
}
