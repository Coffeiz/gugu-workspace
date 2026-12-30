// 同一行内的对象组独立补位。保持 DOM 顺序和原有挂载点，让浏览器按最高列撑开容器。
export function observeObjectFlow(root:HTMLElement) {
  const rows = Array.from(root.querySelectorAll<HTMLElement>('.chat-smart-layout-view .smart-object-flow'))
  if (!rows.length || typeof ResizeObserver === 'undefined') return () => {}
  const groups = rows.map(row=>({row, items:Array.from(row.children) as HTMLElement[]}))
  let frame = 0
  function update() {
    for (const {row,items} of groups) {
      if (!row.clientWidth || !items.length) continue
      const style = getComputedStyle(row)
      const gap = parseFloat(style.columnGap)
      const width = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const columns = Math.min(items.length, Math.max(1, Math.floor((width + gap) / (260 + gap))))
      // 单列保留自然文档流，加载或折叠时无需逐项测量。
      row.classList.toggle('is-packed', columns>1)
      if (columns===1) continue
      row.style.setProperty('--flow-columns', String(columns))
      const heights = items.map(item=>item.offsetHeight)
      const ends = Array<number>(columns).fill(0)
      items.forEach((item,index)=>{
        const column = ends.indexOf(Math.min(...ends))
        const start = ends[column]!
        item.style.setProperty('--flow-column', String(column+1))
        item.style.setProperty('--flow-start', start+'px')
        ends[column] = start + heights[index]! + gap
      })
    }
  }
  const observer = new ResizeObserver(()=>{
    if (!frame) frame = requestAnimationFrame(()=>{ frame=0; update() })
  })
  for (const {row,items} of groups) {
    observer.observe(row)
    items.forEach(item=>observer.observe(item))
  }
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  }
}
