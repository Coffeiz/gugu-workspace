import { onBeforeUnmount } from 'vue'

export function sidePreviewLayout(leftSpace: number, rightSpace: number, preferred: number, minimum: number) {
  const available = Math.max(leftSpace, rightSpace)
  if (available < minimum) return { side: 'stack', width: '100%' } as const
  const side = leftSpace >= preferred || leftSpace >= rightSpace ? 'left' : 'right'
  return { side, width: Math.min(preferred, available) + 'px' } as const
}

// 以离开当前行前的鼠标位置和详情近边两端为三角形，跨行时短暂保留预览。
export function useSidePreview(bounds: () => DOMRect | undefined, select: (id: string) => void) {
  let origin: { x: number; y: number } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: { id: string; x: number; y: number } | undefined

  function reset() {
    clearTimeout(timer)
    pending = undefined
    origin = undefined
  }
  onBeforeUnmount(reset)

  function move(event: MouseEvent, id: string, current?: string) {
    const point = { x: event.clientX, y: event.clientY }
    const rect = current && current !== id && origin ? bounds() : undefined
    if (rect && origin) {
      const edge = origin.x < rect.left ? rect.left : rect.right
      const progress = (point.x - origin.x) / (edge - origin.x)
      const offset = point.y - origin.y
      if (progress > 0 && progress <= 1 &&
        offset >= (rect.top - origin.y) * progress - 4 &&
        offset <= (rect.bottom - origin.y) * progress + 4) {
        // 穿过多行只更新候选项，不重新计时。反向移动立即响应。
        if (!pending || Math.abs(point.x - edge) <= Math.abs(pending.x - edge)) {
          if (!pending) {
            timer = setTimeout(() => {
              const target = pending
              reset()
              if (target) {
                origin = target
                select(target.id)
              }
            }, 220)
          }
          pending = { id, ...point }
          return
        }
      }
    }
    reset()
    origin = point
    if (current !== id) select(id)
  }
  return { move, reset }
}
