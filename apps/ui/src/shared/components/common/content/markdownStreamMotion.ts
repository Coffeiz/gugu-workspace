export const markdownStreamMotionDuration = 260

const streamFadeEasing = 'cubic-bezier(0.22, 1, 0.36, 1)'

export function animateStreamFade(element: Element, elapsed = 0, mode: 'body' | 'label' = 'body') {
  const label = mode === 'label'
  const anim = element.animate?.(
    label
      ? [
          {
            opacity: 0.2,
            filter: 'blur(1px)',
            transform: 'translateY(4px)',
            color: 'var(--theme-content-primary)',
          },
          {
            opacity: 1,
            filter: 'blur(0.3px)',
            transform: 'translateY(-0.5px)',
            color: 'var(--theme-content-primary)',
            offset: 0.55,
          },
          {
            opacity: 1,
            filter: 'none',
            transform: 'translateY(0)',
          },
        ]
      : [
          { color: 'var(--theme-content-primary)', opacity: 0, filter: 'blur(1px)', top: '4px', easing: 'ease-out' },
          { color: 'var(--theme-content-primary)', opacity: 1, filter: 'blur(0.3px)', top: '-0.5px', offset: 0.45 },
          { opacity: 1, filter: 'blur(0)', top: '0px', offset: 0.75 },
          { opacity: 1, filter: 'none', top: '0px' },
        ],
    { duration: markdownStreamMotionDuration, easing: label ? streamFadeEasing : 'linear', fill: 'backwards' },
  )
  // 用 currentTime 直接接续已播放进度，避免负 delay 在 DOM 重建后跳帧或重闪。
  if (anim && elapsed > 0) anim.currentTime = elapsed
}

// 重新挂载流式长回复时，历史内容直接显示，动画只覆盖最近的行内片段。
const maxAnimatedFragments = 24

type Reveal = { start: number; end: number; time: number }

export function createMarkdownStreamMotion() {
  let previousText = ''
  let pending: Reveal[] = []
  let fragments = new Map<string, HTMLSpanElement>()

  return (root: HTMLElement, animate: boolean): (() => void) | undefined => {
    const previous = fragments
    fragments = new Map()
    const raw = root.textContent ?? ''
    const text = raw.trimEnd()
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
    // 淡入批次都在末尾。包含尾部空白反向定位，避免每一帧遍历历史段落。
    let last: Node = root
    while (last.lastChild) last = last.lastChild
    walker.currentNode = last
    let end = raw.length
    while (end > pending[0].start && nodes.length < maxAnimatedFragments) {
      const node = walker.currentNode
      if (node instanceof Text) {
        const start = end - node.length
        if (node.length && !node.parentElement?.closest('.md-svg-slot')) nodes.push({ node, start, end })
        end = start
      }
      if (!walker.previousNode()) break
    }

    const wrappers: HTMLSpanElement[] = []
    for (const entry of nodes) {
      for (let index = pending.length - 1; index >= 0 && wrappers.length < maxAnimatedFragments; index--) {
        const batch = pending[index]
        const from = Math.max(entry.start, batch.start) - entry.start
        const to = Math.min(entry.end, batch.end) - entry.start
        const chunk = entry.node.data.slice(from, to)
        if (from >= to || !chunk.trim()) continue
        // 复用仍在播放的片段，避免每批增量重新创建整条高光尾迹的动画。
        const key = `${batch.time}:${entry.start + from}:${entry.start + to}`
        const existing = previous.get(key)
        const span = existing ?? document.createElement('span')
        span.style.position = 'relative'
        // 从右向左拆分，较早片段的偏移不变，整段命中时无需拆分。
        if (to < entry.node.length) entry.node.splitText(to)
        const part = from ? entry.node.splitText(from) : entry.node
        part.before(span)
        span.replaceChildren(part)
        fragments.set(key, span)
        wrappers.push(span)
        if (!existing) animateStreamFade(span, now - batch.time)
      }
    }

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
