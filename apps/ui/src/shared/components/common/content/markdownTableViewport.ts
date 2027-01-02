import './markdownTableViewport.css'

export function wrapMarkdownTablesForScroll(content: HTMLElement): void {
  for (const table of content.querySelectorAll<HTMLTableElement>('table')) {
    if (table.parentElement?.classList.contains('md-table-scroll')) continue
    const wrapper = document.createElement('div')
    wrapper.className = 'md-table-scroll'
    table.replaceWith(wrapper)
    wrapper.appendChild(table)
  }
}

function scrollViewport(content: HTMLElement): HTMLElement {
  for (let ancestor = content.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (/^(auto|scroll|overlay)$/.test(getComputedStyle(ancestor).overflowY)) return ancestor
  }
  return document.documentElement
}

function parseAlpha(color: string): number {
  if (!color || color === 'transparent') return 0
  const match = color.match(/rgba?\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)|\/\s*([\d.]+)\s*\)/)
  return match ? Number(match[1] ?? match[2]) : 1
}

/** 沿表格祖先收集真实底色，让浮动表头里的半透明 --table-header-bg 与固定表头叠出完全一致的颜色。 */
function applyTableBackdrop(header: HTMLElement, table: HTMLElement): void {
  const tints: string[] = []
  let base = ''
  for (let node: HTMLElement | null = table.parentElement; node; node = node.parentElement) {
    const color = getComputedStyle(node).backgroundColor
    const alpha = parseAlpha(color)
    if (alpha <= 0) continue
    if (alpha >= 0.99) { base = color; break }
    tints.push(`linear-gradient(${color}, ${color})`)
  }
  header.style.backgroundColor = base
  header.style.backgroundImage = tints.join(', ')
}

const HEADER_CELL_STYLE_PROPERTIES = [
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'font-variant-numeric',
  'letter-spacing',
  'line-height',
  'color',
  'background-color',
  'text-align',
  'vertical-align',
  'white-space',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'border-top-width',
  'border-top-style',
  'border-top-color',
  'border-right-width',
  'border-right-style',
  'border-right-color',
  'border-bottom-width',
  'border-bottom-style',
  'border-bottom-color',
  'border-left-width',
  'border-left-style',
  'border-left-color',
] as const

function cloneHeader(table: HTMLTableElement, scaleX: number): HTMLTableElement {
  const clone = table.cloneNode(false) as HTMLTableElement
  for (const part of table.querySelectorAll(':scope > colgroup, :scope > thead')) clone.append(part.cloneNode(true))
  clone.removeAttribute('id')
  clone.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'))
  clone.style.width = clone.style.minWidth = `${table.getBoundingClientRect().width / scaleX}px`
  const cells = clone.querySelectorAll<HTMLElement>('thead :is(th, td)')
  table.querySelectorAll<HTMLElement>('thead :is(th, td)').forEach((cell, index) => {
    const target = cells[index]
    if (!target) return
    const style = getComputedStyle(cell)
    for (const property of HEADER_CELL_STYLE_PROPERTIES) {
      target.style.setProperty(property, style.getPropertyValue(property))
    }
    target.style.width = `${cell.getBoundingClientRect().width / scaleX}px`
    target.style.boxSizing = 'border-box'
  })
  return clone
}

export function createMarkdownTableViewport(host: HTMLElement, content: HTMLElement, explicitViewport?: HTMLElement, label = '横向滚动表格') {
  let viewport = explicitViewport ?? scrollViewport(content)
  // 将控件挂在滚动区外，避免虚拟行先滚动、下一帧才补偿控件位置。
  let overlayHost = viewport.parentElement?.matches('[data-markdown-table-overlay-host]') ? viewport.parentElement : host
  const header = document.createElement('div')
  header.className = 'md-floating-table-head'
  header.hidden = true
  header.inert = true
  header.setAttribute('aria-hidden', 'true')

  const scrollbar = document.createElement('div')
  scrollbar.className = 'md-floating-table-scroll'
  scrollbar.hidden = true
  scrollbar.tabIndex = 0
  scrollbar.setAttribute('role', 'region')
  scrollbar.setAttribute('aria-label', label)
  const track = document.createElement('div')
  scrollbar.append(track)

  const observedTables = new Set<HTMLTableElement>()
  let tables: HTMLTableElement[] = []
  let shownHeader: HTMLTableElement | undefined
  let headerKey = ''
  let viewportDirty = false
  let scroller: HTMLElement | undefined
  let frame = 0
  function update() {
    frame = 0
    if (!host.isConnected) return
    if (viewportDirty || !viewport.contains(content)) {
      syncViewport()
      viewportDirty = false
    }
    const bounds = viewport.getBoundingClientRect()
    const origin = overlayHost.getBoundingClientRect()
    // DOMRect 使用屏幕坐标，浮层和滚动条使用布局坐标。聊天窗口过渡期间两者可能有缩放差。
    if (!origin.width || !origin.height) return
    const scaleX = origin.width / overlayHost.offsetWidth || 1
    const scaleY = origin.height / overlayHost.offsetHeight || 1
    const viewportScaleY = bounds.height / viewport.offsetHeight || 1
    const viewportTop = bounds.top + viewport.clientTop * viewportScaleY
    const top = viewport === document.documentElement ? 0 : Math.max(0, viewportTop)
    const bottom = viewport === document.documentElement ? window.innerHeight : Math.min(window.innerHeight, viewportTop + viewport.clientHeight * viewportScaleY)
    const localX = (x: number) => (x - origin.left) / scaleX - overlayHost.clientLeft
    const localY = (y: number) => (y - origin.top) / scaleY - overlayHost.clientTop
    let pinned: HTMLTableElement | undefined
    let wide: HTMLElement | undefined
    for (const table of tables) {
      const wrapper = table.parentElement!
      const rect = wrapper.getBoundingClientRect()
      if (top < bottom && rect.top < top && rect.bottom > top && table.tHead
        && table.tHead.getBoundingClientRect().top < top) pinned ??= table
      if (top < bottom && rect.top < bottom && rect.bottom > bottom && wrapper.scrollWidth > wrapper.clientWidth + 1) wide ??= wrapper
    }
    header.hidden = !pinned
    if (pinned) {
      const wrapper = pinned.parentElement!
      // 表体变高不必克隆表头。列宽、表头内容、主题或视口变化时再同步。
      const key = [pinned.tHead!.innerHTML, pinned.getBoundingClientRect().width / scaleX,
        ...Array.from(pinned.tHead!.querySelectorAll('th,td'), cell => cell.getBoundingClientRect().width / scaleX)].join('|')
      if (shownHeader !== pinned || key !== headerKey) {
        headerKey = key
        header.replaceChildren(cloneHeader(pinned, scaleX))
        applyTableBackdrop(header, pinned)
      }
      const height = pinned.tHead!.getBoundingClientRect().height / scaleY
      const visible = Math.min(height, (wrapper.getBoundingClientRect().bottom - top) / scaleY)
      header.style.top = `${localY(top)}px`
      header.style.left = `${localX(wrapper.getBoundingClientRect().left)}px`
      header.style.width = `${wrapper.clientWidth}px`
      header.style.height = `${visible}px`
      const clone = header.firstElementChild as HTMLElement
      clone.style.transform = `translate(${-wrapper.scrollLeft}px, ${visible - height}px)`
    } else if (shownHeader) {
      header.replaceChildren()
      header.style.backgroundColor = ''
      header.style.backgroundImage = ''
    }
    shownHeader = pinned

    scrollbar.hidden = !wide
    scroller = wide
    if (wide) {
      track.style.width = `${wide.scrollWidth}px`
      scrollbar.style.width = `${wide.clientWidth}px`
      scrollbar.style.left = `${localX(wide.getBoundingClientRect().left)}px`
      scrollbar.style.top = `${localY(bottom) - scrollbar.offsetHeight}px`
      if (scrollbar.scrollLeft !== wide.scrollLeft) scrollbar.scrollLeft = wide.scrollLeft
    }
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update)
  }
  function syncViewport() {
    if (explicitViewport) return
    const nextViewport = scrollViewport(content)
    const nextOverlayHost = nextViewport.parentElement?.matches('[data-markdown-table-overlay-host]') ? nextViewport.parentElement : host
    if (nextViewport !== viewport) {
      if (viewport !== content) resize?.unobserve(viewport)
      viewport = nextViewport
      if (viewport !== content) resize?.observe(viewport)
    }
    if (nextOverlayHost !== overlayHost) {
      overlayHost = nextOverlayHost
      overlayHost.append(header, scrollbar)
    }
  }
  function refresh() {
    // KeepAlive 移动和重新挂载时重新定位，普通增量不在 DOM 写入阶段强制计算样式。
    if (viewport !== document.documentElement && !viewport.contains(content)) viewportDirty = true
    tables = Array.from(content.querySelectorAll<HTMLTableElement>('table'))
      .filter(table => !table.closest('.md-floating-table-head') && table.parentElement?.matches('.md-table-scroll'))
    for (const table of observedTables) {
      if (!tables.includes(table)) {
        resize?.unobserve(table)
        observedTables.delete(table)
      }
    }
    for (const table of tables) {
      if (!observedTables.has(table)) {
        resize?.observe(table)
        observedTables.add(table)
      }
    }
    if (!overlayHost.contains(header)) overlayHost.append(header, scrollbar)
    schedule()
  }
  function syncScroll() {
    if (scroller && scrollbar.scrollLeft !== scroller.scrollLeft) scroller.scrollLeft = scrollbar.scrollLeft
  }

  function invalidateViewport() {
    viewportDirty = true
    headerKey = ''
    schedule()
  }
  const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(entries => {
    if (entries.some(entry => entry.target === viewport)) invalidateViewport()
    else schedule()
  }) : null
  const themeObserver = typeof MutationObserver !== 'undefined'
    ? new MutationObserver(invalidateViewport)
    : null
  resize?.observe(content)
  if (content !== viewport) resize?.observe(viewport)
  themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-family'] })
  document.addEventListener('scroll', schedule, { capture: true, passive: true })
  window.addEventListener('resize', invalidateViewport)
  document.addEventListener('transitionend', schedule, true)
  scrollbar.addEventListener('scroll', syncScroll, { passive: true })
  refresh()
  return { refresh, invalidateViewport, dispose() {
    resize?.disconnect()
    themeObserver?.disconnect()
    window.removeEventListener('resize', invalidateViewport)
    document.removeEventListener('transitionend', schedule, true)
    document.removeEventListener('scroll', schedule, true)
    if (frame) cancelAnimationFrame(frame)
    header.remove()
    scrollbar.remove()
  } }
}
