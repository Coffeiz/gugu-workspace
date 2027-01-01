// 规划器不依赖 DOM 和组件类型。单位是实际内容区的 CSS 像素。
export type Measure = {
  height: number
  wideHeight: number
  minWidth: number
  preferredWidth: number
  span?: 1 | 2
  follow?: boolean
}
export type Mode = 'single' | 'rows' | 'packed' | 'mixed' | 'trailing' | 'paired'
type Placement = { top: number; column: '1' | '2' | '1 / -1' }
type Candidate = { mode: Mode; full: boolean[]; cost: number }

export const gridMinWidth = 720

type Box = { height: number; full: boolean; follow?: boolean }

function place(cards: readonly Box[], gap: number, mode: Mode) {
  let left = 0, right = 0, waste = 0, imbalance = 0
  const positions: Placement[] = []
  function align() {
    const diff = Math.abs(left - right)
    waste += diff
    imbalance = Math.max(imbalance, diff)
    left = right = Math.max(left, right)
  }
  const rows = mode === 'rows'
  let paired = false, crossing = 0, splits = 0
  for (const [i, { height, full, follow }] of cards.entries()) {
    const diff = Math.abs(left - right)
    const next = cards[i + 1]
    // 跨列前必须等待长列。单独计入这段中间留白，避免与自然列尾等价。
    if (full || (mode === 'paired' && next?.follow && !next.full && diff < height - gap)) {
      crossing += diff
      align()
    }
    const previous = positions[i - 1]
    const linked = follow && previous && !full && !cards[i - 1]!.full
    // 同列只比短列多一两个间距时，优先跟在关联项下方。
    let first = full || (rows ? !paired : left <= right)
    if (!rows && linked && diff <= gap * 2) first = previous.column === '1'
    const top = first ? left : right
    const column = full ? '1 / -1' : first ? '1' : '2'
    if (linked && top !== previous.top && column !== previous.column) splits++
    positions.push({ top, column })
    if (first) left = top + height + gap
    if (!first || full) right = top + height + gap
    if (rows && paired && !full) align()
    paired = !full && !paired
  }
  align()
  return { positions, height: Math.max(0,left-gap), waste, imbalance, crossing, splits }
}

export function packSmartCards(cards: readonly Box[], gap: number, mode: Mode = 'packed') {
  return place(cards, gap, mode).positions
}

// 只比较有限个候选，不枚举所有列组合。完整分组、固定跨度、可读下限先于评分。
export function planLayout(cards: Measure[], width: number, gap: number, previous?: Mode) {
  const lane = (width-gap)/2
  const mandatory = cards.map(card => card.span === 2 || lane < card.minWidth)
  if (width < gridMinWidth || cards.length < 2 || mandatory.every(Boolean)) {
    return { mode:'single' as const, full:cards.map(()=>true) }
  }
  const candidates: Candidate[] = []
  function consider(mode: Mode, full: boolean[]) {
    let compression = 0
    const boxes = cards.map((card,i) => {
      const wide = full[i]!
      const height = wide ? card.wideHeight : card.height
      compression += height * Math.max(0, 1 - (wide ? width : lane) / card.preferredWidth)
      return { height, full:wide, follow:card.follow }
    })
    const {height, waste, imbalance, crossing, splits} = place(boxes, gap, mode)
    // 同高时优先整行对齐。每项成本折算为纵向距离，小幅波动保留已选方案。
    const stability = previous && previous !== mode ? Math.min(24, height * 0.04) : 0
    const cost = height + waste * 0.15 + imbalance * 0.1 + compression * 0.25 + stability
      + crossing * 0.25 + splits * gap
    candidates.push({ mode, full, cost })
  }
  consider('rows',mandatory)
  if (cards.some(card => card.follow)) consider('paired',mandatory)
  consider('packed',mandatory)
  const flexible = cards.map((card,i) => mandatory[i] ||
    (card.span !== 1 && (card.wideHeight + gap < card.height || card.preferredWidth > lane * 1.5)))
  // 整行只留下一个半宽单元时，让该单元也用满可用空间。
  for (let i = 0; i < cards.length; i++) {
    if ((i === 0 || flexible[i-1]) && (i === cards.length-1 || flexible[i+1]) && cards[i]!.span !== 1) flexible[i] = true
  }
  if (flexible.some((value,i) => value !== mandatory[i])) consider('mixed', flexible)
  const last = cards.length - 1
  if (flexible[last] && !mandatory[last]) consider('trailing', mandatory.map((wide,i) => wide || i === last))
  if (cards.every(card => card.span !== 1)) consider('single', cards.map(()=>true))
  return candidates.reduce((best, next) => next.cost < best.cost ? next : best)
}
