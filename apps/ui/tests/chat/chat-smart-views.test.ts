// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { sanitizeChatHtml } from '@/utils/markdown'
import { renderMd, renderMdStream } from '@/components/common/gugu-chat/messages/markdown'
import { decorateChatSources } from '@/components/common/gugu-chat/sessions/chatSources'

import { serializeSmartDsl } from '@/components/common/gugu-chat/messages/smart/serializeSmartDsl'
const fence = (data: object) => ['摘要', '', '```gugu-ui', serializeSmartDsl(data), '```'].join('\n')

function render(data: object) {
  const host = document.createElement('div')
  host.innerHTML = sanitizeChatHtml(renderMd(fence(data)))
  return host
}

const objectView = { layout:{ type:'stack', children:[{type:'object-list',kind:'project',ids:[3,2]}] } }
it('对象块经过 Markdown 清洗后保留顺序，拒绝伪造业务数据及路径越界', async () => {
  const { parseObjectBlock } = await import('@/components/common/gugu-chat/messages/smart/objectBlock')
  const slot = render(objectView).querySelector<HTMLElement>('[data-smart-objects]')!
  expect(parseObjectBlock(JSON.parse(slot.dataset.smartObjects!))).toEqual({density:'compact',refs:[{kind:'project',key:3},{kind:'project',key:2}]})
  expect(parseObjectBlock({type:'object',kind:'file',path:'/personal/图纸.pdf'}).density).toBe('detail')
  for (const block of [
    {type:'object',kind:'project',id:1,name:'伪造'},
    {type:'object-list',kind:'project',ids:[1,1]},
    {type:'object',kind:'file',id:1},
    {type:'object',kind:'file',path:'/personal/../secret'},
    {type:'object',kind:'file',path:'/etc/example'},
  ]) expect(render({layout:{type:'stack',children:[block]}}).querySelector('[data-smart-objects]')).toBeNull()
})

it('未知组件与未闭合围栏保留正文，闭合后加载对象', () => {
  const unknown = render({ layout: {type:'unknown'} })
  expect(unknown.querySelector('.chat-smart-view')).toBeNull()
  expect(unknown.textContent).toContain('摘要')
  const streaming = renderMdStream('摘要\n\n```gugu-ui\nproject 1')
  expect(streaming).toContain('摘要')
  expect(streaming).toContain(i18n.global.t('smartView.generating'))
  expect(streaming).not.toContain('layout')
  const completed = renderMdStream(fence(objectView))
  expect(completed).toContain('data-smart-objects')
  expect(completed).not.toContain(i18n.global.t('smartView.generating'))
})

it('滑块同步更新绑定指标和进度，并在混入异常项时继续筛选列表', async () => {
  const { createApp, h, nextTick } = await import('vue')
  const { default: Citations } = await import('@/components/common/gugu-chat/messages/GuguChatCitations.vue')
  const source = fence({ layout: { type: 'stack', children: [
    { type: 'grid', columns: 2, children: [
      { type: 'metric', label: '进行中', value: 2, icon: 'ri-trello-line' },
      { type: 'progress', label: '项目进度', value: 62, unit: '%', icon: 'unregistered' },
      { type: 'input', label: '未知控件' },
    ] },
    { type: 'button', label: '无效按钮', action: { type: 'submit', id: 12 } },
    { type: 'switch', label: '比较口径', default: 'deadline', options: [
      { id: 'deadline', label: '按截止日', children: [{ type: 'text', text: '甲项目先到期' }] },
      { id: 'effort', label: '按工作量', children: [
        { type: 'grid', columns: 2, children: [
          { type: 'section', label: '乙项目更快收尾', children: [
            { type: 'grid', columns: 4, children: [
              { type: 'stack', children: [
                { type: 'button', label: '查看乙项目', action: { type: 'open-object', kind: 'project', id: 24 } },
              ] },
            ] },
          ] },
        ] },
      ] },
    ] },
    { type: 'metric', label: '筛选上限', bind: 'threshold', unit: '%' },
    { type: 'progress', label: '筛选进度', bind: 'threshold', max: 80, unit: '点' },
    { type: 'slider', id: 'threshold', label: '进度上限', min: 0, max: 100, value: 65 },
    { type: 'slider', id: 'total', label: '总量', min: 0, max: 200, value: 100 },
    { type: 'progress', label: '使用比例', bind: { type: 'ratio', numerator: 'threshold', denominator: 'total' }, unit: '%' },
    { type: 'metric', label: '使用比例', bind: { type: 'ratio', numerator: 'threshold', denominator: 'total' }, unit: '%' },
    { type: 'list', filter: { slider: 'threshold', operator: 'lte' }, items: [
      { label: '项目甲', value: 62, action: { type: 'open-object', kind: 'project', id: 12 } },
      { label: '项目乙', value: 90, action: { type: 'open-object', kind: 'file', id: 34 } },
    ] },
    { type: 'button', label: '打开项目', action: { type: 'open-object', kind: 'project', id: 12 } },
  ] } }) + '\n\n后续说明'
  const host = document.createElement('div')
  const app = createApp({ render: () => h(Citations, { html: renderMd(source), text: source, presenting: false }) }).use(i18n)
  app.mount(host)
  try {
    await nextTick()
    const bubbles = host.querySelectorAll('.chat-assistant-content > .msg-bubble')
    expect(bubbles).toHaveLength(1)
    const blocks = bubbles[0]!.children
    expect(blocks).toHaveLength(3)
    expect(blocks[0]?.textContent?.trim()).toBe('摘要')
    expect(blocks[1]?.querySelector('.chat-smart-view')?.closest('.msg-bubble')).toBe(bubbles[0])
    expect(blocks[2]?.textContent?.trim()).toBe('后续说明')
    const choice = host.querySelector<HTMLButtonElement>('button[data-smart-choice="effort"]')
    const effortPanel = host.querySelector<HTMLElement>('[data-smart-panel="effort"]')
    const deadlinePanel = host.querySelector<HTMLElement>('[data-smart-panel="deadline"]')
    expect(effortPanel?.hidden).toBe(true)
    expect(deadlinePanel?.hidden).toBe(false)
    choice?.click()
    expect(choice?.getAttribute('aria-pressed')).toBe('true')
    expect(effortPanel?.hidden).toBe(false)
    expect(effortPanel?.querySelector('button[data-smart-kind="project"]')?.getAttribute('data-smart-id')).toBe('24')
    expect(effortPanel?.querySelector('[data-columns="4"] button[data-smart-kind]')).not.toBeNull()
    expect(deadlinePanel?.hidden).toBe(true)
    const slider = host.querySelector<HTMLInputElement>('input[type=range]')!
    const metric = host.querySelector('.chat-smart-metric[data-smart-bind] strong')
    const boundProgress = host.querySelector<HTMLProgressElement>('.chat-smart-progress-block[data-smart-bind] progress')
    const progressLabel = boundProgress?.parentElement?.querySelector('strong')
    const total = host.querySelector<HTMLInputElement>('input[data-smart-slider="total"]')!
    const ratio = host.querySelector<HTMLProgressElement>('.chat-smart-progress-block[data-smart-numerator] progress')
    const ratioLabel = ratio?.parentElement?.querySelector('strong')
    const ratioMetric = host.querySelector('.chat-smart-metric[data-smart-numerator] strong > span:first-child')
    const rows = [...host.querySelectorAll<HTMLElement>('[data-smart-compare]')]
    expect(metric?.textContent).toBe('65%')
    expect(boundProgress?.value).toBe(65)
    expect(progressLabel?.textContent).toBe('65点')
    expect(ratio?.value).toBe(65)
    expect(host.textContent).not.toContain('未知控件')
    expect(host.textContent).not.toContain('无效按钮')
    expect(rows[0]?.querySelector('button[data-smart-kind="project"]')?.getAttribute('data-smart-id')).toBe('12')
    expect(rows[1]?.textContent).toContain('项目乙')
    expect(rows[1]?.querySelector('a,button[data-smart-kind]')).toBeNull()
    expect(rows.map(row => row.hidden)).toEqual([false, true])
    expect(host.querySelector('[data-smart-icon="ri-trello-line"] svg')).not.toBeNull()
    expect(host.querySelector('[data-smart-icon="unregistered"]')).toBeNull()
    slider.value = '95'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(rows.map(row => row.hidden)).toEqual([false, false])
    expect(metric?.textContent).toBe('95%')
    expect(boundProgress?.value).toBe(80)
    expect(progressLabel?.textContent).toBe('80点')
    slider.value = '30'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(rows.map(row => row.hidden)).toEqual([true, true])
    expect(metric?.textContent).toBe('30%')
    expect(boundProgress?.value).toBe(30)
    expect(ratio?.value).toBe(30)
    total.value = '80'
    total.dispatchEvent(new Event('input', { bubbles: true }))
    expect(ratio?.value).toBe(37.5)
    expect(ratioLabel?.textContent).toBe('37.5%')
    expect(ratioMetric?.textContent).toBe('37.5')
    total.value = '0'
    total.dispatchEvent(new Event('input', { bubbles: true }))
    expect(ratio?.value).toBe(0)
    expect(ratioMetric?.textContent).toBe('—')
    expect(ratioLabel?.querySelector<HTMLElement>('[data-smart-unit]')?.hidden).toBe(true)
    total.value = '20'
    total.dispatchEvent(new Event('input', { bubbles: true }))
    expect(ratio?.value).toBe(100)
    expect(ratioLabel?.textContent).toBe('150%')
    expect(ratioLabel?.querySelector<HTMLElement>('[data-smart-unit]')?.hidden).toBe(false)
    expect(host.querySelector<HTMLElement>('[data-smart-empty]')?.hidden).toBe(false)
    const standaloneButton = [...host.querySelectorAll('.chat-smart-button')].find(button => button.textContent === '打开项目')
    expect(standaloneButton?.getAttribute('data-smart-id')).toBe('12')
    expect(host.querySelector('progress')?.getAttribute('value')).toBe('62')
  } finally {
    app.unmount()
  }
})

it('多选实时计数和求和，数字与文字输入更新绑定目标', async () => {
  const { createApp, h, nextTick } = await import('vue')
  const { default: Citations } = await import('@/components/common/gugu-chat/messages/GuguChatCitations.vue')
  const source = fence({ layout: { type: 'stack', children: [
    { type: 'checklist', id: 'tasks', label: '今日待办', items: [
      { label: '整理资料', value: 1.5, checked: true }, { label: '核对清单', value: 2 },
    ] },
    { type: 'metric', label: '已选', bind: { type: 'count', source: 'tasks' }, unit: '项' },
    { type: 'metric', label: '合计', bind: { type: 'sum', source: 'tasks' }, unit: '小时' },
    { type: 'progress', label: '工时占用', max: 4, bind: { type: 'sum', source: 'tasks' } },
    { type: 'input', id: 'budget', label: '预算', inputType: 'number', value: 2.5 },
    { type: 'progress', label: '预算占用', bind: 'budget', max: 4 },
    { type: 'input', id: 'title', label: '标题', inputType: 'text', value: '<b>试排</b>' },
    { type: 'metric', label: '预览', bind: 'title' },
  ] } })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ render: () => h(Citations, { html: renderMd(source), text: source, presenting: false }) }).use(i18n)
  app.mount(host)
  try {
    await nextTick()
    const count = host.querySelector('[data-smart-operation="count"] strong')
    const total = host.querySelector('.chat-smart-metric[data-smart-operation="sum"] strong')
    const hours = host.querySelector<HTMLProgressElement>('progress[aria-label="工时占用"]')
    expect(count?.textContent).toBe('1项')
    expect(total?.textContent).toBe('1.5小时')
    const options = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
    options[1].click()
    expect(count?.textContent).toBe('2项')
    expect(total?.textContent).toBe('3.5小时')
    expect(hours?.value).toBe(3.5)
    options[0].click()
    expect(total?.textContent).toBe('2小时')
    const budget = host.querySelector<HTMLInputElement>('input[type="number"]')!
    const budgetBar = host.querySelector<HTMLProgressElement>('progress[aria-label="预算占用"]')
    expect(budgetBar?.value).toBe(2.5)
    budget.value = '3.2'
    budget.dispatchEvent(new Event('input', { bubbles: true }))
    expect(budgetBar?.value).toBe(3.2)
    budget.value = ''
    budget.dispatchEvent(new Event('input', { bubbles: true }))
    expect(budgetBar?.parentElement?.querySelector('strong > span:first-child')?.textContent).toBe('—')
    const title = host.querySelector<HTMLInputElement>('input[type="text"]')!
    const preview = host.querySelector('[data-smart-bind="title"] strong')
    expect(preview?.textContent).toBe('<b>试排</b>')
    title.value = '<img src="x">'
    title.dispatchEvent(new Event('input', { bubbles: true }))
    expect(preview?.textContent).toBe('<img src="x">')
    expect(preview?.querySelector('img')).toBeNull()
  } finally {
    app.unmount()
    host.remove()
  }
})

it.each(['line', 'bar'])('多系列 %s 图表按共用横轴显示各组数值并保留缺测', kind => {
  const host = render({ layout: {
    type: 'chart', kind, label: '气温', unit: '°C', labels: ['周一', '周二'],
    series: [{ label: '最高', values: [12, 14] }, { label: '最低', values: [4, null] }],
  } })
  const rows = [...host.querySelectorAll('[data-smart-point]')]
  expect(rows).toHaveLength(2)
  expect(rows.map(row => row.firstElementChild?.textContent)).toEqual(['周一', '周二'])
  expect([...rows[0]!.querySelectorAll('[data-smart-series-label]')].map(value => value.textContent)).toEqual(['12°C', '4°C'])
  expect([...rows[1]!.querySelectorAll('[data-smart-series-label]')].map(value => value.textContent)).toEqual(['14°C', '—'])
})

it('切换卡片可同时包含单系列柱状图和多系列折线图', () => {
  const labels = ['周一', '周二']
  const highest = { label: '最高', values: [12, 14] }
  const host = render({ layout: {
    type: 'switch', label: '气温', options: [
      { id: 'overview', label: '总览', children: [
        { type: 'chart', kind: 'bar', label: '最高温', labels, series: [highest] },
      ] },
      { id: 'comparison', label: '对比', children: [
        { type: 'chart', kind: 'line', label: '温差', labels,
          series: [highest, { label: '最低', values: [4, 6] }] },
      ] },
    ],
  } })
  const values = (kind: string) => [...host.querySelectorAll(
    `[data-smart-chart="${kind}"] [data-smart-point]:first-child [data-smart-series-label]`,
  )].map(value => value.textContent)
  expect(values('bar')).toEqual(['12'])
  expect(values('line')).toEqual(['12', '4'])
})

it('折线图保留缺测，滑块和数字输入分别筛选绑定图表', async () => {
  const { updateSmartViewControl } = await import('@/components/common/gugu-chat/messages/smart/chatSmartLayout')
  const points = [{ label: '一月', value: 3 }, { label: '二月', value: null }, { label: '三月', value: 7 }]
  const host = render({ layout: { type: 'stack', children: [
    { type: 'slider', id: 'ceiling', label: '上限', min: 0, max: 10, value: 5 },
    { type: 'input', id: 'floor', label: '下限', inputType: 'number', value: 5 },
    { type: 'chart', kind: 'line', label: '趋势', points, filter: { source: 'ceiling', operator: 'lte' } },
    { type: 'chart', kind: 'bar', label: '分布', points, filter: { source: 'floor', operator: 'gte' } },
  ] } })
  const range = host.querySelector<HTMLInputElement>('input[type="range"]')!
  const floor = host.querySelector<HTMLInputElement>('input[type="number"]')!
  const line = host.querySelector('[data-smart-chart="line"]')!
  const bar = host.querySelector('[data-smart-chart="bar"]')!
  expect(line.querySelector('canvas')).not.toBeNull()
  expect(line.querySelectorAll('[data-smart-point]')[1]?.textContent).toContain('—')
  updateSmartViewControl(range)
  updateSmartViewControl(floor)
  const visibleValues = (chart: Element) => [...chart.querySelectorAll('[data-smart-compare]:not([hidden])')].map(row => row.getAttribute('data-smart-compare'))
  expect(visibleValues(line)).toEqual(['3'])
  expect(visibleValues(bar)).toEqual(['7'])
  floor.value = '10'
  updateSmartViewControl(floor)
  expect(visibleValues(bar)).toEqual([])
  expect(bar.querySelector<HTMLElement>('[data-smart-empty]')?.hidden).toBe(false)
  floor.value = ''
  updateSmartViewControl(floor)
  expect(visibleValues(bar)).toEqual(['3', '7'])
  expect(visibleValues(line)).toEqual(['3'])
})

it('智能界面保留允许的颜色，忽略未知颜色并继续展示组件', () => {
  const host = render({ layout: { type: 'stack', children: [
    { type: 'text', text: '需关注', color: 'warning' },
    { type: 'metric', label: '已完成', value: 2, color: 'success' },
    { type: 'progress', label: '项目进度', value: 62, color: 'info' },
    { type: 'slider', id: 'threshold', label: '进度上限', min: 0, max: 100, value: 65, color: 'accent' },
    { type: 'text', text: '默认颜色', color: 'danger" style="color:red' },
  ] } })
  const view = host.querySelector('.chat-smart-layout-view')!
  expect([...view.querySelectorAll<HTMLElement>('[data-smart-color]')]
    .map(element => element.dataset.smartColor)).toEqual(['warning', 'success', 'info', 'accent'])
  expect(view.textContent).toContain('默认颜色')
  expect(view.querySelector('[style]')).toBeNull()
})

it('时间轴保留顺序，排名随权重改变，向导校验并保留输入', async () => {
  const { createApp, h, nextTick } = await import('vue')
  const { default: Citations } = await import('@/components/common/gugu-chat/messages/GuguChatCitations.vue')
  const source = fence({ layout: { type: 'stack', children: [
    { type: 'timeline', label: '进展', items: [
      { when: '11-20', label: '完成初稿', status: 'done' },
      { when: '后续', label: '交付终稿', status: 'planned', action: { type: 'open-object', kind: 'project', id: 12 } },
    ] },
    { type: 'slider', id: 'speed', label: '速度', min: 0, max: 10, value: 10 },
    { type: 'slider', id: 'size', label: '大小', min: 0, max: 10, value: 0 },
    { type: 'ranking', label: '排序', criteria: [
      { id: 'speed', label: '速度', weight: 'speed' }, { id: 'size', label: '大小', weight: 'size' },
    ], items: [
      { label: '甲', scores: { speed: 9, size: 3 } }, { label: '乙', scores: { speed: 6, size: 9 } },
    ] },
    { type: 'wizard', label: '制定计划', steps: [
      { id: 'entry', label: '输入工时', required: ['hours'], children: [
        { type: 'input', id: 'hours', label: '工时', inputType: 'number' },
      ] },
      { id: 'preview', label: '预览', children: [{ type: 'metric', label: '可用工时', bind: 'hours' }] },
    ] },
  ] } })
  const host = document.createElement('div')
  const app = createApp({ render: () => h(Citations, { html: renderMd(source), text: source, presenting: false }) }).use(i18n)
  app.mount(host)
  try {
    await nextTick()
    const milestones = [...host.querySelectorAll('.chat-smart-timeline li')]
    expect(milestones.map(item => item.querySelector('strong')?.textContent)).toEqual(['完成初稿', '交付终稿'])
    expect(milestones[1].querySelector('button[data-smart-kind="project"]')?.getAttribute('data-smart-id')).toBe('12')
    const ranking = () => [...host.querySelectorAll('.chat-smart-ranking li strong')].map(row => row.textContent)
    expect(ranking()).toEqual(['甲', '乙'])
    const size = host.querySelector<HTMLInputElement>('input[data-smart-slider="size"]')!
    size.value = '10'
    size.dispatchEvent(new Event('input', { bubbles: true }))
    expect(ranking()).toEqual(['乙', '甲'])
    expect(host.querySelector('[data-smart-score]')?.textContent).toBe('7.5')
    host.querySelector<HTMLButtonElement>('[data-smart-reset-weights]')?.click()
    expect(ranking()).toEqual(['甲', '乙'])
    expect(size.value).toBe('0')
    const advance = host.querySelector<HTMLButtonElement>('[data-smart-step="next"]')!
    const preview = host.querySelector<HTMLElement>('[data-smart-step-panel="preview"]')!
    advance.click()
    expect(preview.hidden).toBe(true)
    expect(host.querySelector<HTMLElement>('.chat-smart-wizard [role="alert"]')?.hidden).toBe(false)
    const input = host.querySelector<HTMLInputElement>('input[data-smart-input="hours"]')!
    input.value = '3.5'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    advance.click()
    expect(preview.hidden).toBe(false)
    expect(preview.querySelector('strong')?.textContent).toBe('3.5')
    preview.querySelector<HTMLButtonElement>('[data-smart-step="previous"]')?.click()
    expect(preview.hidden).toBe(true)
    expect(input.value).toBe('3.5')
  } finally {
    app.unmount()
  }
})

it('共享状态控制双栏与会话切换，收起后保留选择且不影响另一张卡', async () => {
  const { createApp, h, nextTick } = await import('vue')
  const { default: Citations } = await import('@/components/common/gugu-chat/messages/GuguChatCitations.vue')
  const source = fence({ state: { panelOpen: true, session: 'main', mode: 'tabs' }, layout: {
    type: 'stack', children: [
      { type: 'button', label: '切换布局', action: { type: 'set-state', state: 'mode', value: 'drawer' } },
      { type: 'text', text: '抽屉布局', when: { state: 'mode', equals: 'drawer' } },
      { type: 'split', fixed: { side: 'primary', width: 'rail' }, secondaryWhen: { state: 'panelOpen', equals: true },
        primary: [{ type: 'toolbar', label: '工具栏', orientation: 'vertical', children: [
          { type: 'button', label: '切换右栏', icon: 'ri-apps-line', variant: 'icon', action: { type: 'toggle-state', state: 'panelOpen' } },
        ] }],
        secondary: [{ type: 'panel', label: '会话区', height: 'regular',
          header: [{ type: 'switch', label: '会话', state: 'session', options: [
            { id: 'main', label: '主助手', children: [{ type: 'text', text: '主会话消息' }] },
            { id: 'art', label: '设计', children: [{ type: 'text', text: '设计会话消息' }] },
          ] }],
          children: [{ type: 'text', text: '模拟消息区域' }],
          footer: [{ type: 'input', id: 'draft', label: '模拟输入', inputType: 'text' }],
        }],
      },
      { type: 'text', text: '当前为设计会话', when: { state: 'session', equals: 'art' } },
    ],
  } })
  const host = document.createElement('div')
  const app = createApp({ render: () => h(Citations, { html: renderMd(source + '\n\n' + source), text: source, presenting: false }) }).use(i18n)
  app.mount(host)
  try {
    await nextTick()
    const [first, second] = host.querySelectorAll('.chat-smart-layout-view')
    const action = (card: Element, key: string) => card.querySelector<HTMLButtonElement>(`button[data-smart-set="${key}"]`)!
    const right = first.querySelector<HTMLElement>('[data-smart-when="panelOpen"]')!
    const art = first.querySelector<HTMLButtonElement>('button[data-smart-choice="art"]')!
    const drawer = first.querySelector<HTMLElement>('[data-smart-when="mode"]')!
    const panel = right.querySelector('.chat-smart-panel')!
    expect(panel.querySelector('header button[data-smart-choice="art"]')).toBe(art)
    expect(panel.querySelector('.chat-smart-panel-body')?.textContent).toContain('模拟消息区域')
    expect(panel.querySelector('footer input')?.getAttribute('aria-label')).toBe('模拟输入')
    expect(action(first, 'panelOpen').getAttribute('aria-label')).toBe('切换右栏')
    expect(drawer.hidden).toBe(true)
    art.click()
    expect(art.getAttribute('aria-pressed')).toBe('true')
    expect(first.querySelector<HTMLElement>('[data-smart-when="session"]')?.hidden).toBe(false)
    action(first, 'panelOpen').click()
    expect(right.hidden).toBe(true)
    action(first, 'panelOpen').click()
    expect(right.hidden).toBe(false)
    expect(art.getAttribute('aria-pressed')).toBe('true')
    action(first, 'mode').click()
    expect(drawer.hidden).toBe(false)
    expect(second.querySelector('button[data-smart-choice="art"]')?.getAttribute('aria-pressed')).toBe('false')
    expect(second.querySelector<HTMLElement>('[data-smart-when="mode"]')?.hidden).toBe(true)
  } finally {
    app.unmount()
  }
})


function dsl(body: string) {
  return sanitizeChatHtml(renderMd('摘要\n\n```gugu-ui\n' + body + '\n```'))
}

it('只识别缩进 DSL，旧围栏、嵌套 JSON、非法路径和重复字段不生成操作', () => {
  const legacy = dsl('{"version":1,"layout":{"type":"object","kind":"project","id":1}}')
  expect(legacy).toContain('chat-smart-view-notice')
  expect(legacy).not.toContain('data-smart-objects')
  for (const lang of ['gugu-ui-dsl', 'gugu-ui-stream']) {
    const source = '```' + lang + '\nproject 1\n'
    for (const html of [renderMd(source + '```'), renderMdStream(source)]) {
      expect(html).not.toContain('data-smart-objects')
      expect(html).toContain('<pre')
    }
  }
  for (const body of ['file "/personal/../a"', 'project 1 id=2','project 1 name=伪造',
    'button label=执行 action={"type":"open-object"}','stack {\n  project 1\n}',
    'project 1 constructor.x=2','project 1 __proto__.admin=true','text "'+'a'.repeat(24001)+'"']) {
    expect(dsl(body)).not.toMatch(/data-smart-objects|data-smart-kind/)
  }
})

it('状态声明错误不污染其他行，时间轴的时间与条件表达式独立', () => {
  const html = dsl('state active=3\ntimeline\n  item when="10:30" label=开始\nfile "/personal/目录/带 空格,逗号.pdf"')
  expect(html).toContain('10:30')
  expect(html).toContain('data-smart-objects')
  expect(html).toContain(i18n.global.t('smartView.invalidLine',{line:1}))
})

it('网格内逐行隔离错误，保留其他分组和页脚，行号不回显内容', () => {
  const html = dsl(['panel label=看板','  @header','    text 今日','  grid 2','    section 项目',
    '      projects [11,22]','    section 资料','      file "未闭合','      note 3','  @footer','    text 完成'].join('\n'))
  expect(html).toContain(i18n.global.t('smartView.invalidLine',{line:8}))
  expect(html).not.toContain('未闭合')
  expect(html.match(/data-smart-objects/g)).toHaveLength(2)
  expect(html).toContain('今日')
  expect(html).toContain('完成')
})

it('简写支持状态、具名双栏、绑定、筛选和受限动作', () => {
  const html = dsl(['state more=true mode=a','split 60:40 fixed=primary:rail secondaryWhen=more:true',
    '  @primary','    button label=详情 toggle=more','    button label=进入 open=project:2',
    '    button label=切换 set=mode:b','    slider id=x label=值 min=1 max=10 value=5',
    '  @secondary','    metric label=数据 bind=x when=mode:a','    list filter=lte:x',
    '      item label=记录 value=1 url="https://example.com/"'].join('\n'))
  for (const key of ['data-smart-fixed','data-smart-set','data-smart-kind','data-smart-when','data-smart-bind','https://example.com/']) expect(html).toContain(key)
  const host = document.createElement('div')
  host.innerHTML = html
  expect(host.querySelector('.chat-smart-view-notice:not([hidden])')).toBeNull()
})

it('流式只提交换行后的完整编号，坏行不阻断下文', () => {
  const start = '~~~gugu-ui\nstack\n  project 1'
  expect(renderMdStream(start)).not.toContain('data-smart-objects')
  const next = renderMdStream(start+'2\n  file "未闭合\n  text 追加内容\n')
  expect(next).toContain('data-smart-objects')
  expect(next).toContain('追加内容')
  expect(next).not.toContain('chat-smart-view-notice')
})

it('网页动作沿用聊天外链行为，无效地址不生成导航入口', () => {
  const host = render({ layout: { type: 'stack', children: [
    { type: 'button', label: '打开网页', action: { type: 'open-url', url: 'https://example.com/?a=1&b=2' } },
    { type: 'button', label: '无效地址', action: { type: 'open-url', url: 'javascript:alert(1)' } },
    { type: 'list', items: [
      { label: '公开资料', action: { type: 'open-url', url: 'http://example.com/docs' } },
      { label: '普通记录', action: { type: 'open-url', url: 'https://user@example.com/' } },
    ] },
  ] } })
  const links = [...host.querySelectorAll<HTMLAnchorElement>('.chat-smart-view a')]
  expect(links.map(link => link.getAttribute('href'))).toEqual(['https://example.com/?a=1&b=2', 'http://example.com/docs'])
  expect(links.every(link => link.target === '_blank' && link.relList.contains('noopener') && link.relList.contains('noreferrer'))).toBe(true)
  expect(host.textContent).not.toContain('无效地址')
  expect(host.textContent).toContain('普通记录')
})

it('智能视图中的链接保留完整标题和详情，同一来源在正文仍显示胶囊', () => {
  const url = 'https://example.com/news'
  const label = '这是一条应当在智能视图的列表中完整展示的长标题'
  const detail = '列表中的附加说明应随标题一起保留'
  const source = fence({ layout: { type: 'list', items: [
    { label, detail, action: { type: 'open-url', url } },
  ] } }) + `\n\n来源：[示例新闻](${url})`
  const decorated = decorateChatSources(renderMd(source), [
    { url, title: '来源标题', site: '示例站点', summary: '', date: '' },
  ])
  const host = document.createElement('div')
  host.innerHTML = sanitizeChatHtml(decorated.html)

  const viewLink = host.querySelector<HTMLAnchorElement>('.chat-smart-view a')
  expect(viewLink?.href).toBe(url)
  expect(viewLink?.target).toBe('_blank')
  expect(viewLink?.textContent).toContain(label)
  expect(viewLink?.textContent).toContain(detail)
  expect(viewLink?.classList.contains('chat-source-pill')).toBe(false)
  expect(host.querySelector<HTMLAnchorElement>('p a.chat-source-pill')?.href).toBe(url)
  expect(decorated.groups).toHaveLength(1)
})

it('无效布局和未注册动作不生成控件', () => {
  for (const layout of [
    { type: 'button', label: '执行', action: { type: 'submit', id: 12 } },
    { type: 'button', label: '执行', action: { type: 'open-object', kind: 'file', id: 12 } },
    { type: 'list', filter: { slider: 'missing', operator: 'lte' }, items: [] },
  ]) {
    const host = render({ layout })
    expect(host.querySelector('.chat-smart-layout-view')).toBeNull()
    expect(host.textContent).toContain(i18n.global.t('smartView.invalidLine',{line:1}))
  }
})

it.each(['','stack\n  '])('增量追加组件和收尾时保留已经编辑的输入框 %s', async prefix => {
  const { createApp, h, nextTick, ref } = await import('vue')
  const { default: Citations } = await import('@/components/common/gugu-chat/messages/GuguChatCitations.vue')
  const source = ref('~~~gugu-ui\n' + prefix + 'input inputType=text id=draft label=草稿\n')
  const presenting = ref(true)
  const host = document.createElement('div')
  const app = createApp({ render: () => h(Citations, {
    html: presenting.value ? renderMdStream(source.value) : renderMd(source.value),
    text: source.value, presenting: presenting.value,
  }) }).use(i18n)
  app.mount(host)
  try {
    const input = host.querySelector('input')!
    input.value = '已输入'
    source.value += (prefix ? '  ' : '') + 'text 追加内容\n'
    await nextTick()
    expect(host.querySelector('input')).toBe(input)
    expect(host.textContent).toContain('追加内容')
    source.value += '~~~'
    presenting.value = false
    await nextTick()
    expect(host.querySelector('input')).toBe(input)
    expect(input.value).toBe('已输入')
  } finally {
    app.unmount()
  }
})

it('同一消息流式追加和重复引用合并读取，资源更新和账号切换隔离旧结果', async () => {
  const { createApp, h, ref, nextTick } = await import('vue')
  const { createPinia } = await import('pinia')
  const { useLiveStore } = await import('@/stores/live')
  const { projectAccessKey } = await import('@/api/projects')
  const { accountBoundaryEpoch } = await import('@/utils/accountBoundary')
  const { default: Citations } = await import('@/components/common/gugu-chat/messages/GuguChatCitations.vue')
  const project = { type:'object', kind:'project', id:11 }
  const text = ref(fence({layout:{type:'stack',children:[project,project,{...project,id:99}]}}))
  const host = document.createElement('div')
  const pinia = createPinia()
  const record = (name:string) => ({id:11,name,status:'active',currentStage:'s',stages:[
    {key:'s',label:'验收',todos:[{id:'1',text:'已完成',done:true},{id:'2',text:'核对资料',done:false}]},
  ]})
  let finish!: (value:ReturnType<typeof record>) => void
  let turn = 0
  const get = vi.fn(async (id:number) => {
    if (id !== 11) throw new Error('内部错误不能展示')
    turn++
    if (turn === 2) return new Promise<ReturnType<typeof record>>(resolve=>{ finish=resolve })
    return record(turn === 1 ? '初始项目' : '当前项目')
  })
  const app = createApp(()=>h(Citations,{html:renderMd(text.value),text:text.value,presenting:false}))
    .use(pinia).use(i18n).provide(projectAccessKey,{get} as any)
  app.mount(host)
  try {
    await vi.waitFor(()=>expect(host.querySelectorAll('progress')).toHaveLength(2))
    expect(host.querySelector('progress')?.value).toBe(50)
    expect(host.textContent).toContain('核对资料')
    expect(host.textContent).toContain(i18n.global.t('mindUi.referenceMissing'))
    expect(host.textContent).not.toContain('内部错误')
    expect(host.querySelector('button[data-smart-kind="project"]')?.getAttribute('data-smart-id')).toBe('11')
    text.value += '\n\n补充说明'
    await nextTick()
    expect(host.textContent).toContain('补充说明')
    expect(turn).toBe(1)
    useLiveStore(pinia).bump('projects')
    await vi.waitFor(()=>expect(turn).toBe(2))
    accountBoundaryEpoch.value++
    await vi.waitFor(()=>expect(host.textContent).toContain('当前项目'))
    finish(record('旧账号回复'))
    await new Promise(resolve=>setTimeout(resolve,0))
    expect(host.textContent).not.toContain('旧账号回复')
    expect(host.querySelectorAll('progress')).toHaveLength(2)
    expect(turn).toBe(3)
  } finally { app.unmount() }
})

it('提示词中的对象示例能直接通过正式渲染器且不会退化为错误提示', () => {
  const prompt = readFileSync(resolve(import.meta.dirname,'../../../../packages/core/resources/prompts/smart_view.md'),'utf8')
  const examples = [...prompt.matchAll(/^```gugu-ui\n([\s\S]*?)\n```/gm)]
  const kinds = examples.flatMap(([,body]) => {
    const host = document.createElement('div')
    host.innerHTML = dsl(body!)
    expect(host.querySelector('.chat-smart-view-notice:not([hidden])')).toBeNull()
    return [...host.querySelectorAll<HTMLElement>('[data-smart-objects]')].map(el=>JSON.parse(el.dataset.smartObjects!).kind)
  })
  expect(kinds).toEqual(expect.arrayContaining(['event','project','file']))
})

// 复现工作台回复的原始缩进和未声明的计数引用。业务数据和路径使用合成值。
const dashboard = `state more=false mode=a
stack
  panel label=工作台
    @header
      text text="示例 · 工作台总览"
    grid 4
      metric label=项目总数 value=72 unit=个
      metric label=进行中 value=7 unit=个
      metric label="120 天内到期" value=10 unit=项
      metric label=启用定时任务 value=6 unit=个
  split 60:40
    @primary
      section label=重点对象 · 详情卡
        grid 2
          project 65
          project 74
          event 107
          event 108
    @secondary
      section label=次要对象 · 紧凑列表
        projects [17] density=compact
        notes [595] density=compact
        canvases [19] density=compact
  section label=多项目进度概览
    grid 2
      project 78
      project 79
      project 87
      project 76
  section label=跨类型业务组合
    grid 3
      stack
        note 673
        sticky 691
        canvas 32
      stack
        scheduled-task 30
        scheduled-task 29
      stack
        client 4
        clients [3] density=compact
        skill "skill-00000000-0000-4000-8000-000000000001"
        skills ["S12","u11"] density=compact
  section label=文件与文件夹
    grid 2
      stack
        file "/personal/a.png"
        files ["/personal/b.pdf","/personal/c.md"] density=compact
      stack
        folder "/personal/d"
        folders ["/personal/e"] density=compact
  section label=交互看板
    switch label=视图 state=mode
      option id=a label=总览
        grid 2
          progress label=编程数学第0段 value=12 max=24 unit=条 color=info
          chart kind=bar label=车队积分 unit=分
            point label=Mercedes value=43
            point label=McLaren value=25
      option id=b label=明细
        slider id=ptsW label=积分权重 min=0 max=10 value=5
        metric label=当前权重 value=5 unit=分 bind=ptsW
        input id=budget label=顾客预算元 inputType=number value=200
        input id=minPrice label=最低档价元 inputType=number value=450
        metric label=预算占最低档比 unit=% bind=budget/minPrice
        checklist id=reqFields label=头像类必填字段
          item label=尺寸
          item label=用途
          item label=是否商用
        metric label=已确认必填项 value=0 unit=项 bind=count:reqFields
    slider id=lapGate label=最快圈门槛 min=85 max=90 value=87
    metric label=门槛内车手 value=5 unit=位 bind=count:gateList
    list label=门槛内最快圈 filter=lte:lapGate
      item label=Ari NORTH detail=Mercedes value=85.407
      item label=Bo SOUTH detail=Red Bull Racing value=86.142
      item label=Lin WEST detail=McLaren value=86.171
      item label=Lee EAST detail=Mercedes value=86.444
  section label=更多
    button label=展开更多 toggle=more
    when=more:true
      timeline label=到期时间轴
        item when="2026-12-31" label=动画剪辑交付截止 detail="项目 78 / 日程 107"
        item when="2027-01-01" label=示例一 截止 detail=项目 70
        item when="2027-02-14" label=示例二 分镜脚本 detail="项目 79 / 日程 108"`

it('工作台的 84 行布局只报告缺失的列表 ID，十种对象和其他交互不受影响', async () => {
  const { parseObjectBlock } = await import('@/components/common/gugu-chat/messages/smart/objectBlock')
  const host = document.createElement('div')
  host.innerHTML = dsl(dashboard)
  const notices = host.querySelectorAll('.chat-smart-view-notice:not([hidden])')
  expect(notices).toHaveLength(1)
  expect(notices[0]?.textContent).toContain(i18n.global.t('smartView.bindingHint'))
  const blocks = [...host.querySelectorAll<HTMLElement>('[data-smart-objects]')]
  const refs = blocks.flatMap(el => parseObjectBlock(JSON.parse(el.dataset.smartObjects!)).refs)
  expect(refs).toHaveLength(26)
  expect(new Set(refs.map(r => r.kind)).size).toBe(10)
  expect(host.textContent).toContain('重点对象 · 详情卡')
  expect(host.textContent).toContain('Bo SOUTH')
  expect(host.textContent).toContain('Red Bull Racing')
  expect(host.querySelectorAll('input[type=range]')).toHaveLength(2)
  expect(host.querySelectorAll('[data-smart-point]')).toHaveLength(2)
})

it('补上列表 id 后计数、比例、切换、清单、条件块均随用户操作更新', async () => {
  const { createApp, h, nextTick } = await import('vue')
  const { default: Citations } = await import('@/components/common/gugu-chat/messages/GuguChatCitations.vue')
  // 对象授权读取单独验证，交互挂载时不访问业务接口。
  const source = dashboard.replace('list label=门槛', 'list id=gateList label=门槛')
  const body = source.slice(source.indexOf('  section label=交互看板'))
  const text = '```gugu-ui\nstate more=false mode=a\nstack\n' + body + '\n```'
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ render: () => h(Citations, { text, html: renderMd(text), presenting:false }) }).use(i18n)
  app.mount(host)
  try {
    await nextTick()
    const amount = (key:string) => host.querySelector(`[data-smart-aggregate="${key}"] strong span`)?.textContent
    const set = (selector:string, value:string) => {
      const input = host.querySelector<HTMLInputElement>(selector)!
      input.value = value
      input.dispatchEvent(new Event('input',{bubbles:true}))
    }
    expect(host.querySelector('.chat-smart-view-notice:not([hidden])')).toBeNull()
    expect(amount('gateList')).toBe('4')
    set('[data-smart-slider="lapGate"]','86')
    expect(amount('gateList')).toBe('1')
    set('[data-smart-slider="lapGate"]','85')
    expect(amount('gateList')).toBe('0')
    host.querySelector<HTMLButtonElement>('[data-smart-choice="b"]')!.click()
    expect(host.querySelector<HTMLElement>('[data-smart-panel="b"]')!.hidden).toBe(false)
    const ratio = () => host.querySelector('[data-smart-numerator] strong span')?.textContent
    expect(ratio()).toBe('44.44')
    set('[data-smart-input="budget"]','225')
    expect(ratio()).toBe('50')
    set('[data-smart-input="minPrice"]','0')
    expect(ratio()).toBe('—')
    host.querySelector<HTMLInputElement>('[data-smart-checklist]')!.click()
    expect(amount('reqFields')).toBe('1')
    const more = host.querySelector<HTMLElement>('[data-smart-when="more"]')!
    expect(more.hidden).toBe(true)
    host.querySelector<HTMLButtonElement>('[data-smart-set="more"]')!.click()
    expect(more.hidden).toBe(false)
    expect(more.textContent).toContain('示例二 分镜脚本')
  } finally { app.unmount(); host.remove() }
})

it('列表计数允许前向引用，拒绝向普通列表求和或使用不存在的数字源', async () => {
  const { updateListCount } = await import('@/components/common/gugu-chat/messages/smart/chatSmartLayout')
  const host = document.createElement('div')
  host.innerHTML = dsl(['metric label=总数 bind=count:rows','metric label=合计 bind=sum:rows',
    'metric label=比例 bind=x/y','list id=rows','  item label=甲','  item label=乙'].join('\n'))
  updateListCount(host.querySelector<HTMLElement>('[data-smart-list]')!)
  expect(host.querySelector('strong span')?.textContent).toBe('2')
  expect(host.textContent).toContain(i18n.global.t('smartView.sumHint'))
  expect(host.textContent).toContain(i18n.global.t('smartView.sourceHint'))
})

it('分区标题错误保留子项，条件错误不展开，重复列表 id 不覆盖首个来源', () => {
  const html = dsl('section label="未闭合\n  text 完好\nwhen=bad:true\n  text 不可见\nlist id=rows\n  item label=甲\nlist id=rows\n  item label=乙')
  expect(html).toContain('完好')
  expect(html).not.toContain('不可见')
  expect(html).toContain('甲')
  expect(html).not.toContain('乙')
  for (const key of ['sectionHint','whenHint','idHint']) expect(html).toContain(i18n.global.t('smartView.'+key))
})
