export const markdownStreamMotionDuration = 260

const streamFadeEasing = 'cubic-bezier(0.22, 1, 0.36, 1)'

export function animateStreamFade(element: Element, delay = 0, options?: { highlight?: boolean }) {
  const baseColor = getComputedStyle(element).color || 'currentColor'
  const highlight = Boolean(options?.highlight)
  element.animate?.(
    highlight
      ? [
          {
            opacity: 0.35,
            filter: 'blur(1px)',
            transform: 'translateY(5px)',
            color: '#ffffff',
            textShadow: '0 0 8px rgba(255, 255, 255, 0.55)',
          },
          {
            opacity: 1,
            filter: 'blur(0)',
            transform: 'translateY(-0.5px)',
            color: '#ffffff',
            textShadow: '0 0 4px rgba(255, 255, 255, 0.3)',
            offset: 0.55,
          },
          {
            opacity: 1,
            filter: 'blur(0)',
            transform: 'translateY(0)',
            color: baseColor,
            textShadow: 'none',
          },
        ]
      : [
          { opacity: 0.35, filter: 'blur(1px)' },
          { opacity: 1, filter: 'blur(0)' },
        ],
    { duration: markdownStreamMotionDuration, delay, easing: streamFadeEasing, fill: 'backwards' },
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
        // 正文流式片段保持默认 inline，避免中文多字词组被当作不可拆分的 inline-block 导致收尾重排。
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
