export const markdownStreamMotionDuration = 260

export const streamHighlight = {
  color: 'var(--theme-content-primary)',
  textShadow: '0 0 4px rgb(var(--theme-content-rgb) / 30%)',
}

const streamFadeEasing = 'cubic-bezier(0.22, 1, 0.36, 1)'

export function animateStreamFade(element: Element, delay = 0, mode: 'body' | 'label' = 'body') {
  const label = mode === 'label'
  element.animate?.(
    label
      ? [
          {
            opacity: 0.35,
            filter: 'blur(1px)',
            transform: 'translateY(5px)',
            ...streamHighlight,
          },
          {
            opacity: 1,
            filter: 'blur(0)',
            transform: 'translateY(-0.5px)',
            ...streamHighlight,
            offset: 0.55,
          },
          {
            opacity: 1,
            filter: 'blur(0)',
            transform: 'translateY(0)',
            textShadow: 'none',
          },
        ]
      : [
          { ...streamHighlight, opacity: 0, filter: 'blur(1px)', top: '4px', easing: 'ease-out' },
          { ...streamHighlight, opacity: 1, filter: 'blur(0)', top: '-0.5px', offset: 0.35 },
          { ...streamHighlight, top: '0px', offset: 0.5 },
          { opacity: 1, filter: 'none', top: '0px', textShadow: 'none' },
        ],
    { duration: markdownStreamMotionDuration, delay, easing: label ? streamFadeEasing : 'linear', fill: 'backwards' },
  )
}

type Reveal = { start: number; end: number; time: number }

export function createMarkdownStreamMotion() {
  let previousText = ''
  let pending: Reveal[] = []

  return (root: HTMLElement, animate: boolean): (() => void) | undefined => {
    const text = (root.textContent ?? '').trimEnd()
    const start = previousText.length
    const appended = text.startsWith(previousText)
    previousText = text

    if (!animate || !appended || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      pending = []
      return
    }

    const now = performance.now()
    pending = pending.filter(batch => now - batch.time < markdownStreamMotionDuration)
    if (text.length > start) pending.push({ start, end: text.length, time: now })
    if (!pending.length) return

    // 增量更新前会撤掉动画包装。按文字偏移恢复仍在播放的批次及其进度。
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const nodes: { node: Text; start: number; end: number }[] = []
    let offset = 0
    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      const end = offset + node.length
      if (end > pending[0].start && node.length && !node.parentElement?.closest('.md-svg-slot')) nodes.push({ node, start: offset, end })
      offset = end
    }

    const wrappers: HTMLSpanElement[] = []
    for (const entry of nodes) {
      for (let index = pending.length - 1; index >= 0; index--) {
        const batch = pending[index]
        const from = Math.max(entry.start, batch.start) - entry.start
        const to = Math.min(entry.end, batch.end) - entry.start
        const chunk = entry.node.data.slice(from, to)
        if (from >= to || !chunk.trim()) continue
        const range = document.createRange()
        range.setStart(entry.node, from)
        range.setEnd(entry.node, to)
        const span = document.createElement('span')
        // 相对定位让行内片段上移，保留中文自然换行，避免 inline-block 收尾重排。
        span.style.position = 'relative'
        range.surroundContents(span)
        wrappers.push(span)
        animateStreamFade(span, batch.time - now)
      }
    }

    // surroundContents 会把单个文本节点拆成前段、动画 span 和后段。
    // 下一次按快照索引更新之前，只撤销本轮动画创建的包装，保留原有行内元素。
    return () => {
      const parents = new Set<Node>()
      for (const span of wrappers) {
        if (!span.parentNode) continue
        parents.add(span.parentNode)
        span.replaceWith(...span.childNodes)
      }
      for (const parent of parents) parent.normalize()
    }
  }
}
