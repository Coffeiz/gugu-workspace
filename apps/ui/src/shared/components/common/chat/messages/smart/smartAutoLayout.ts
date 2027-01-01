import type { SmartNode } from './smartTree'

type Container = Extract<SmartNode,{type:'stack'|'section'|'grid'}>
type Fragments = WeakMap<SmartNode,string>

function free(node:SmartNode) {
  return node.when == null && node.span == null
}

// 只拆无修饰的布局容器。保留显式间距、条件、装饰、跨列和诊断所在的外壳。
function plain(node:SmartNode, type:'grid'|'stack'): node is Container {
  return node.type === type && Object.keys(node).every(key=>['type','children','columns'].includes(key))
}

function layout(columns:number, parts:string[]) {
  return `<div class="chat-smart-layout" data-columns="${columns}">${parts.join('')}</div>`
}

function analytics(nodes:SmartNode[]) {
  return nodes.some(n=>n.type==='chart') && nodes.some(n=>n.type==='timeline' || n.type==='ring')
}

export function expandSplit(node:Extract<SmartNode,{type:'split'}>) {
  if (node.fixed || node.secondaryWhen || !free(node) || !node.primary?.every(free) || !node.secondary?.every(free)) return false
  const lanes = [node.primary,node.secondary].map(items=>{
    if (items?.length!==1) return items ?? []
    const first = items[0]!
    return (first.type==='section' || first.type==='stack') && free(first) ? first.children ?? [] : items
  })
  return lanes.some(analytics) && lanes.some(items=>items.some(n=>n.type==='grid' &&
    n.children?.some(child=>child.type==='object' || child.type==='object-list')))
}

export function objectRow(body:string, count:number) {
  const flow = count >= 3 ? ' smart-object-flow' : ''
  return `<div class="smart-inline${flow}">${body}</div>`
}

export function isFlowObject(item:SmartNode, fragments:Fragments) {
  return (item.type==='object' || item.type==='object-list') && free(item) && fragments.has(item)
}

// 仅拼接连续且无修饰的纯对象行。保留原索引，后续字段配对仍能对应原节点。
export function mergeObjectRows(nodes:SmartNode[], parts:string[], fragments:Fragments) {
  for (let i=0; i<nodes.length; i++) {
    const start = i
    const groups:string[] = []
    while (i<nodes.length) {
      const row = nodes[i]!
      if (row.type!=='row' || !fragments.has(row) || !row.children?.length ||
          Object.keys(row).some(k=>k!=='type' && k!=='children') ||
          !row.children.every(item=>isFlowObject(item,fragments))) break
      for (const child of row.children) groups.push(fragments.get(child)!)
      i++
    }
    if (i-start>1) {
      parts[start]=objectRow(groups.join(''),groups.length)
      parts.fill('',start+1,i)
    }
  }
}

// 仅把同类短字段成对分组。窄栏用原顺序换回一列，长译文和文本输入保留整行。
function pairFields(nodes:SmartNode[], parts:string[]) {
  const short = (n:SmartNode) => (n.type==='metric' || (n.type==='input' && n.inputType==='number'))
    && typeof n.label==='string' && n.label.length<=18
  const groups:string[] = []
  for (let i=0; i<nodes.length; i++) {
    const left = nodes[i]!, right = nodes[i+1]
    if (right && left.type===right.type && short(left) && short(right)) {
      groups.push(`<div class="smart-field-pair">${parts[i]}${parts[i+1]}</div>`)
      i++
    } else groups.push(parts[i]!)
  }
  if (groups.length < nodes.length) return layout(1,groups)
}

// 只组合已经校验、转义的片段。原节点只渲染一次，不改变计数、依赖登记或报错行号。
export function arrangeGroup(parent:Container, parts:string[], fragments:Fragments, columns:number): string | undefined {
  const nodes = parent.children!
  if (!free(parent) || nodes.some(n=>!free(n) || !fragments.has(n))) return
  const html = (node:SmartNode)=>fragments.get(node)!
  const ready = (items:SmartNode[])=>items.every(n=>free(n) && fragments.has(n))
  if (parent.type==='grid') {
    if (columns===1) return
    const stacks = nodes.map(n=>plain(n,'stack') ? n.children ?? [] : [])
    // 三块降到双栏时，图表与相邻的控件组并排，避免末行只有半幅图表。
    if (columns===3 && plain(parent,'grid') && nodes.length===3 &&
        ['checklist','slider','list','progress'].includes(nodes[0]!.type) && nodes[2]!.type==='chart' &&
        stacks[1]!.length && ready(stacks[1]!) && stacks[1]!.every(n=>['input','metric','slider','list','checklist'].includes(n.type))) {
      const tall = stacks[1]!.some(n=>n.type==='list' || n.type==='checklist') || stacks[1]!.length>6
      return `<div class="chat-smart-layout smart-control-grid${tall?' is-tall':''}" data-columns="3">${parts.join('')}</div>`
    }
    // 仅在末行落单时跨列，显式条件和跨列不参与。
    if (plain(parent,'grid') && nodes.at(-1)?.type==='chart') {
      return `<div class="chat-smart-layout smart-chart-grid" data-columns="${columns}">${parts.join('')}</div>`
    }
    if (stacks.some(items=>!items.length || !ready(items))) return
    // 双栏中共享筛选源的图表和列表同行，后续编辑区独立成行。
    if (stacks.length===2 && columns===2) {
      const [left,right] = stacks as [SmartNode[],SmartNode[]]
      const chart = right[0]!
      const source = (chart.filter as {source?:unknown}|undefined)?.source
      if (chart.type==='chart' && source && left.some(n=>n.type==='slider' && n.id===source)
          && left.every(n=>['slider','metric','list'].includes(n.type))) {
        const rest = right.slice(1)
        const inputs = rest.filter(n=>n.type==='input')
        const tail = rest.findIndex(n=>n.type==='switch' || n.type==='wizard')
        if (inputs.length < 2 || inputs.length > 4 || !inputs.every((n,i)=>rest[i]===n)) return
        const fields = layout(1,[layout(inputs.length,inputs.map(html)),...rest.slice(inputs.length,tail<0?rest.length:tail).map(html)])
        return layout(1,[layout(2,[parts[0]!,html(chart)]),tail<0?fields:layout(2,[fields,layout(1,rest.slice(tail).map(html))])])
      }
    }
    // 末列的附件集合单独成行，避免把其余资源列拉高。
    const last = stacks.at(-1)!
    const section = last[0]!
    if (stacks.length>1 && last.length===1 && section.type==='section' && section.children &&
        stacks.every(s=>s.length===1 && s[0]!.type==='section')) {
      const children = section.children
      const start = children.findIndex(isFile)
      if (start>0 && children.slice(start).every(isFile) && ready(children) &&
          Object.keys(section).every(key=>['type','label','children'].includes(key))) {
        // 保留“联系人与文件”等标题的作用范围，整组跨列。
        return layout(1,[layout(stacks.length-1,parts.slice(0,-1)),parts.at(-1)!])
      }
    }
    return
  }
  if (parent.type==='section' || plain(parent,'stack')) {
    // 只组合位于首尾的单张图和短指标，保持阅读顺序，窄栏由网格自动换行。
    const chart = nodes.findIndex(node => node.type === 'chart')
    if (nodes.length >= 2 && nodes.length <= 5 && (chart === 0 || chart === nodes.length - 1) &&
        nodes.every((node, index) => index === chart || (node.type === 'metric' &&
          typeof node.label === 'string' && node.label.length <= 18 &&
          (typeof node.value !== 'string' || node.value.length <= 24)))) {
      const metrics = layout(1, parts.filter((_, index) => index !== chart))
      return layout(2, chart === 0 ? [parts[chart]!, metrics] : [metrics, parts[chart]!])
    }
    const paired = pairFields(nodes,parts)
    if (paired) return paired
  }
  const first = nodes[0]!
  if (plain(first,'grid') && first.children && ready(first.children)) {
    const cards = first.children
    const bars = nodes.slice(1)
    if (cards.length>=2 && cards.length<=4 && cards.length===bars.length &&
        cards.every(n=>n.type==='object' && n.kind===cards[0]!.kind) &&
        bars.every(n=>n.type==='progress') && (first.columns ?? 2)!==1) {
      return layout(cards.length,cards.map((n,i)=>layout(1,[html(n),html(bars[i]!)])))
    }
  }
  // 长时间轴另起整行，避免相邻图表下方出现与条目数成比例的空白。
  const timeline = nodes.at(-1)!
  if (timeline.type==='timeline' && (timeline.items?.length ?? 0)>4 &&
      nodes.length>2 && nodes.slice(0,-1).every(n=>['chart','ring','sparkline'].includes(n.type))) {
    return layout(1,[layout(2,parts.slice(0,-1)),parts.at(-1)!])
  }
  if (nodes.length===3 && analytics(nodes) && nodes.filter(n=>n.type==='chart').length===1 &&
      nodes.every(n=>['chart','ring','timeline'].includes(n.type)) && (first.type==='chart'||nodes[2]!.type==='chart')) {
    const aside = `<div class="smart-analysis">${layout(1,nodes.filter(n=>n.type!=='chart').map(html))}</div>`
    return layout(2,first.type==='chart'?[parts[0]!,aside]:[aside,parts[2]!])
  }
  if (nodes.length>1 && nodes.length<=4 && nodes.some(isFile) && nodes.every(n=>isFile(n)||n.type==='object-list')) {
    return layout(Math.min(nodes.length,3),parts)
  }
}

function isFile(node:SmartNode) {
  return (node.type==='object'||node.type==='object-list') && (node.kind==='file'||node.kind==='folder')
}
