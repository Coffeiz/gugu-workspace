import { gridMinWidth, packSmartCards, planLayout, type Measure, type Mode } from './plan'

const selector = '.chat-smart-layout[data-columns="2"]'
type Cell = { element: HTMLElement; interior?: HTMLElement }
type Grid = {
  element: HTMLElement
  cells: Cell[]
  parent?: Grid
  mode?: Mode
  width?: number
  signature?: string
}

function describe(element: HTMLElement): Cell {
  // 只估算连续包装内唯一的自适应网格。面板、折叠和交互边界不参与父级的高度预测。
  let interior = element
  while (!interior.matches(selector)) {
    if (!interior.matches('.chat-smart-layout,.chat-smart-section:not(.chat-smart-timeline)')) return { element }
    const children = interior.querySelectorAll<HTMLElement>(':scope > :not(.smart-heading)')
    if (children.length !== 1) return { element }
    interior = children[0]!
  }
  return { element, interior }
}

function visible(element: HTMLElement) {
  return element.getClientRects().length > 0
}

function measure({element, interior}: Cell): Measure {
  const height = element.getBoundingClientRect().height
  const style = getComputedStyle(element)
  const minWidth = parseFloat(style.getPropertyValue('--flow-min')) || 300
  const preferredWidth = parseFloat(style.getPropertyValue('--flow-ideal')) || 360
  const span = element.dataset.uiSpan === '2' ? 2 : element.dataset.uiSpan === '1' ? 1 : undefined
  const base = {follow:element.hasAttribute('data-flow-follow'), height, wideHeight:height, minWidth, preferredWidth, span} satisfies Measure
  if (!interior || !visible(interior)) return base
  const gap = parseFloat(getComputedStyle(interior).rowGap) || 0
  const items = Array.from(interior.children).filter((el): el is HTMLElement => el instanceof HTMLElement && visible(el))
    .map(el => ({height:el.getBoundingClientRect().height, full:el.dataset.uiSpan === '2'}))
  if (items.length < 2) return base
  // 从子项实测值同时推算单列和双列，避免采用新布局后因自身变矮而反复切换。
  const chrome = height - interior.getBoundingClientRect().height
  const narrow = items.reduce((sum,item) => sum + item.height + gap, -gap)
  const wide = Math.max(...packSmartCards(items,gap).map((pos,i) => pos.top + items[i]!.height))
  return { ...base, height:chrome + narrow, wideHeight:chrome + wide }
}

function update(group: Grid) {
  const {element, cells} = group
  if (!visible(element)) { group.signature = undefined; return }
  const style = getComputedStyle(element)
  const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const gap = parseFloat(style.rowGap) || 0
  const active = cells.filter(cell => visible(cell.element))
  const measurements = width >= gridMinWidth ? active.map(measure) : []
  // 同一帧内子网格和父级可能同时收到通知。缓存包含可见项身份和预测值，不能只比较总高度。
  const signature = [width, gap, ...active.map((cell, i) => {
    const m = measurements[i]
    return [cells.indexOf(cell), cell.element.offsetWidth, cell.element.getBoundingClientRect().height, m?.height, m?.wideHeight, m?.minWidth, m?.preferredWidth].join('/')
  })].join('|')
  if (signature === group.signature) return
  group.signature = signature
  const previous = group.width && Math.abs(group.width-width) < 24 ? group.mode : undefined
  const plan = width >= gridMinWidth ? planLayout(measurements,width,gap,previous) : undefined
  group.width = width
  group.mode = plan?.mode ?? 'single'
  element.classList.toggle('is-packed', group.mode !== 'single')
  if (!plan || group.mode === 'single') return
  // 先定列宽，再读取这一宽度下的真实高度。所有调整只写网格位置，不移动 DOM。
  active.forEach(({element:card},i) => {
    const column = plan.full[i] ? '1 / -1' : '1'
    if ((card.style.getPropertyValue('--flow-column') === '1 / -1') !== plan.full[i])
      card.style.setProperty('--flow-column', column)
  })
  const positions = packSmartCards(active.map(({element:card},i) => ({
    height:card.getBoundingClientRect().height, full:plan.full[i]!, follow:measurements[i]!.follow,
  })),gap,plan.mode)
  positions.forEach(({top,column},i) => {
    const style = active[i]!.element.style
    if (style.getPropertyValue('--flow-column') !== column) style.setProperty('--flow-column',column)
    if (style.getPropertyValue('--flow-start') !== top+'px') style.setProperty('--flow-start',top+'px')
  })
}

export function observeSmartLayout(root: HTMLElement) {
  if (typeof ResizeObserver === 'undefined') return () => {}
  const grids = new Map<Element,Grid>()
  const owners = new Map<Element,Grid>()
  const dirty = new Set<Grid>()
  let frame = 0
  function flush() {
    frame = 0
    for (const group of grids.values()) {
      if (!dirty.has(group)) continue
      update(group)
    }
    dirty.clear()
  }
  const observer = new ResizeObserver(entries => {
    for (const {target} of entries) {
      for (let group = owners.get(target); group; group = group.parent) dirty.add(group)
    }
    if (!frame && dirty.size) frame = requestAnimationFrame(flush)
  })
  for (const element of root.querySelectorAll<HTMLElement>('.chat-smart-layout-view ' + selector)) {
    const parent = element.parentElement?.closest(selector)
    const cells = Array.from(element.children, child => describe(child as HTMLElement))
    const group: Grid = {element, cells, parent:parent ? grids.get(parent) : undefined}
    grids.set(element,group)
    dirty.add(group)
    for (const item of [element, ...cells.map(cell => cell.element)]) {
      owners.set(item,group)
      observer.observe(item,{box:'border-box'})
    }
  }
  flush()
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  }
}
