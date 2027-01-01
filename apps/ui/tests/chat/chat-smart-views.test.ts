// @vitest-environment jsdom
import { packSmartCards, planLayout } from '@/components/common/chat/messages/smart/layout/plan'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { sanitizeChatHtml } from '@/utils/markdown'
import { renderMd, renderMdStream } from '@/components/common/chat/messages/markdown'
import { decorateChatSources } from '@/components/common/chat/sessions/chatSources'

const fence = (body: string) => ['摘要', '', '```gugu-ui', body, '```'].join('\n')

function dsl(body: string) {
  return sanitizeChatHtml(renderMd(fence(body)))
}

function render(body: string) {
  const host = document.createElement('div')
  host.innerHTML = dsl(body)
  return host
}

const objectView = '@projects([3,2])'
it('对象块经过 Markdown 清洗后保留顺序，拒绝伪造业务数据及路径越界', async () => {
  const { parseObjectBlock } = await import('@/components/common/chat/messages/smart/objectBlock')
  const slot = render(objectView).querySelector<HTMLElement>('[data-smart-objects]')!
  expect(parseObjectBlock(JSON.parse(slot.dataset.smartObjects!))).toEqual({density:'compact',refs:[{kind:'project',key:3},{kind:'project',key:2}]})
  const file = render('@file("/personal/图纸.pdf")').querySelector<HTMLElement>('[data-smart-objects]')!
  expect(parseObjectBlock(JSON.parse(file.dataset.smartObjects!)).density).toBe('detail')
  for (const body of [
    '@project(1, name: 伪造)',
    '@projects([1,1])',
    '@file(id: 1)',
    '@file("/personal/../secret")',
    '@file("/etc/example")',
  ]) expect(render(body).querySelector('[data-smart-objects]')).toBeNull()
})

it('未知组件与未闭合围栏保留正文，闭合后加载对象', () => {
  const unknown = render('unknown')
  expect(unknown.querySelector('.chat-smart-view')).toBeNull()
  expect(unknown.textContent).toContain('摘要')
  const streaming = renderMdStream('摘要\n\n```gugu-ui\n@project(1)')
  expect(streaming).toContain('摘要')
  expect(streaming).toContain(i18n.global.t('smartView.generating'))
  expect(streaming).not.toContain('layout')
  const completed = renderMdStream(fence(objectView))
  expect(completed).toContain('data-smart-objects')
  expect(completed).not.toContain(i18n.global.t('smartView.generating'))
})

it('滑块同步更新绑定指标和进度，并在混入异常项时继续筛选列表', async () => {
  const { createApp, h, nextTick } = await import('vue')
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  const source = fence(`@stack {
  @grid(2) {
    @metric(label: "进行中", value: 2, icon: ri-trello-line)
    @progress(label: "项目进度", value: 62, unit: "%", icon: unregistered)
    @input(label: "未知控件")
  }
  @button(label: "无效按钮", action.type: submit, action.id: 12)
  @switch(label: "比较口径", default: deadline) {
    @option(id: deadline, label: "按截止日") {
      @text("甲项目先到期")
    }
    @option(id: effort, label: "按工作量") {
      @grid(2) {
        @section(乙项目更快收尾) {
          @grid(2) {
            @stack {
              @button(label: "查看乙项目", open: "project:24")
            }
          }
        }
      }
    }
  }
  @metric(label: "筛选上限", bind: threshold, unit: "%")
  @progress(label: "筛选进度", bind: threshold, max: 80, unit: "点")
  @slider(id: threshold, label: "进度上限", min: 0, max: 100, value: 65)
  @slider(id: total, label: "总量", min: 0, max: 200, value: 100)
  @progress(label: "使用比例", bind: ratio(threshold, total), unit: "%")
  @metric(label: "使用比例", bind: ratio(threshold, total), unit: "%")
  @list(filter: lte(threshold)) {
    @item(label: "项目甲", value: 62, open: "project:12")
    @item(label: "项目乙", value: 90, open: "file:34")
  }
  @button(label: "打开项目", open: "project:12")
}`) + '\n\n后续说明'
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
    expect(effortPanel?.querySelector('[data-columns="2"] button[data-smart-kind]')).not.toBeNull()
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
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  const source = fence(`@stack {
  @checklist(id: tasks, label: "今日待办") {
    @item(label: "整理资料", value: 1.5, checked: true)
    @item(label: "核对清单", value: 2)
  }
  @metric(label: "已选", bind: count(tasks), unit: "项")
  @metric(label: "合计", bind: sum(tasks), unit: "小时")
  @progress(label: "工时占用", max: 4, bind: sum(tasks))
  @input(id: budget, label: "预算", inputType: number, value: 2.5)
  @progress(label: "预算占用", bind: budget, max: 4)
  @input(id: title, label: "标题", inputType: text, value: "<b>试排</b>")
  @metric(label: "预览", bind: title)
}`)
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
  const host = render(`@chart(kind: ${kind}, label: "气温", unit: "°C", labels: [周一,周二]) {
  @series(label: "最高", values: [12,14])
  @series(label: "最低", values: [4,null])
}`)
  const rows = [...host.querySelectorAll('[data-smart-point]')]
  expect(rows).toHaveLength(2)
  expect(rows.map(row => row.firstElementChild?.textContent)).toEqual(['周一', '周二'])
  expect([...rows[0]!.querySelectorAll('[data-smart-series-label]')].map(value => value.textContent)).toEqual(['12°C', '4°C'])
  expect([...rows[1]!.querySelectorAll('[data-smart-series-label]')].map(value => value.textContent)).toEqual(['14°C', '—'])
})

it('切换卡片可同时包含单系列柱状图和多系列折线图', () => {
  const host = render(`@switch(label: "气温") {
  @option(id: overview, label: "总览") {
    @chart(kind: bar, label: "最高温", labels: [周一,周二]) {
      @series(label: "最高", values: [12,14])
    }
  }
  @option(id: comparison, label: "对比") {
    @chart(kind: line, label: "温差", labels: [周一,周二]) {
      @series(label: "最高", values: [12,14])
      @series(label: "最低", values: [4,6])
    }
  }
}`)
  const values = (kind: string) => [...host.querySelectorAll(
    `[data-smart-chart="${kind}"] [data-smart-point]:first-child [data-smart-series-label]`,
  )].map(value => value.textContent)
  expect(values('bar')).toEqual(['12'])
  expect(values('line')).toEqual(['12', '4'])
})

it('折线图保留缺测，滑块和数字输入分别筛选绑定图表', async () => {
  const { updateSmartViewControl } = await import('@/components/common/chat/messages/smart/chatSmartLayout')
  const host = render(`@stack {
  @slider(id: ceiling, label: "上限", min: 0, max: 10, value: 5)
  @input(id: floor, label: "下限", inputType: number, value: 5)
  @chart(kind: line, label: "趋势", filter: lte(ceiling)) {
    @point(label: "一月", value: 3)
    @point(label: "二月", value: null)
    @point(label: "三月", value: 7)
  }
  @chart(kind: bar, label: "分布", filter: gte(floor)) {
    @point(label: "一月", value: 3)
    @point(label: "二月", value: null)
    @point(label: "三月", value: 7)
  }
}`)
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

it('项目色板覆盖滑块和单系列图，混合指定颜色时保留显式颜色并忽略任意样式', async () => {
  const { PROJECT_COLOR_OPTIONS, extractProjectAccent } = await import('@/utils/projectColors')
  const { applySmartColors, chartColors } = await import('@/components/common/chat/messages/smart/smartColors')
  const keys = PROJECT_COLOR_OPTIONS.map(option => option.key)
  const automatic = chartColors([undefined, keys[0], 'unknown', ...keys.slice(2), undefined])
  expect(automatic[0]).toBe(keys[1])
  expect(automatic[1]).toBe(keys[0])
  expect(chartColors(Array(keys.length + 1).fill(null))).toEqual([...keys,keys[0]])
  const host = document.createElement('div')
  host.innerHTML = dsl([
    ...keys.map((key,index) => `@slider(id: s${index}, label: "阈值", min: 0, max: 10, value: 5, color: ${key})`),
    `@chart(kind: line, label: "趋势", color: sky) {
  @point(label: "周一", value: 2)
}`,
    `@chart(kind: pie, label: "分类") {
  @point(label: "甲", value: 1, color: "url(test)")
  @point(label: "乙", value: 2, color: amber)
  @point(label: "丙", value: 3, color: info)
}`,
  ].join('\n'))
  expect(host.innerHTML).not.toContain('url(test)')
  expect(host.querySelector('figure')?.dataset.smartColor).toBe('sky')
  expect([...host.querySelectorAll<HTMLElement>('.chat-smart-swatch')].map(s => s.dataset.smartColor))
    .toEqual(['sage','amber','info'])
  applySmartColors(host)
  expect([...host.querySelectorAll<HTMLElement>('label.chat-smart-slider')].map(el => el.style.getPropertyValue('--smart-view-color')))
    .toEqual(PROJECT_COLOR_OPTIONS.map(option => extractProjectAccent(option.value)))
})

it('智能界面保留允许的颜色，警告未知颜色并继续展示组件', () => {
  const host = render(`@stack {
  @text("需关注", color: warning)
  @metric(label: "已完成", value: 2, color: success)
  @progress(label: "项目进度", value: 62, color: info)
  @slider(id: threshold, label: "进度上限", min: 0, max: 100, value: 65, color: accent)
  @text("默认颜色", color: "danger\\" style=\\"color:red")
}`)
  const view = host.querySelector('.chat-smart-layout-view')!
  expect([...view.querySelectorAll<HTMLElement>('[data-smart-color]')]
    .map(element => element.dataset.smartColor)).toEqual(['warning', 'success', 'info', 'accent'])
  expect(view.textContent).toContain('默认颜色')
  expect(view.textContent).not.toContain('color:red')
  expect(view.querySelector('[data-smart-warning]')?.textContent).toContain('amber')
  expect(view.querySelector('[style]')).toBeNull()
})

it('时间轴保留顺序，排名随权重改变，向导校验并保留输入', async () => {
  const { createApp, h, nextTick } = await import('vue')
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  const source = fence(`@stack {
  @timeline(label: "进展") {
    @item(when: "11-20", label: "完成初稿", status: done)
    @item(when: 后续, label: "交付终稿", status: planned, open: "project:12")
  }
  @slider(id: speed, label: "速度", min: 0, max: 10, value: 10)
  @slider(id: size, label: "大小", min: 0, max: 10, value: 0)
  @ranking(label: "排序") {
    @criterion(id: speed, label: "速度", weight: speed)
    @criterion(id: size, label: "大小", weight: size)
    @item(label: "甲", scores.speed: 9, scores.size: 3)
    @item(label: "乙", scores.speed: 6, scores.size: 9)
  }
  @wizard(label: "制定计划") {
    @step(id: entry, label: "输入工时", required: [hours]) {
      @input(id: hours, label: "工时", inputType: number)
    }
    @step(id: preview, label: "预览") {
      @metric(label: "可用工时", bind: hours)
    }
  }
}`)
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
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  const source = fence(`@state(panelOpen: true, session: main, mode: tabs)
@stack {
  @button(label: "切换布局", set: "mode:drawer")
  @text("抽屉布局", when: "mode:drawer")
  @grid(2) {
    @stack {
      @toolbar(label: "工具栏", orientation: vertical) {
        @button(label: "切换右栏", icon: ri-apps-line, variant: icon, toggle: panelOpen)
      }
    }
    @stack(when: "panelOpen:true") {
      @panel(label: "会话区", height: regular) {
        @header {
          @switch(label: "会话", state: session) {
            @option(id: main, label: "主助手") {
              @text("主会话消息")
            }
            @option(id: art, label: "设计") {
              @text("设计会话消息")
            }
          }
        }
        @text("模拟消息区域")
        @footer {
          @input(id: draft, label: "模拟输入", inputType: text)
        }
      }
    }
  }
  @text("当前为设计会话", when: "session:art")
}`)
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

// 工作台黑盒验收 0–16。断言用户看到的行号、修正方向和可继续使用的组件。
const threshold = '@slider(id: x, label: "阈值", min: 0, max: 10, value: 5)'
it('0 和 12：正常指标与非法颜色均显示数值，只有非法颜色产生警告', () => {
  const host = render('@metric(label: "对照", value: 42)\n@metric(label: "指标", value: 5, color: cyan)')
  expect([...host.querySelectorAll('.chat-smart-metric strong')].map(el => el.textContent)).toEqual(['42','5'])
  expect(host.querySelector('[data-smart-error]')).toBeNull()
  const warnings = host.querySelectorAll('[data-smart-warning]')
  expect(warnings).toHaveLength(1)
  expect(warnings[0]!.textContent).toContain('2')
  expect(warnings[0]!.textContent).toContain('teal')
  expect(host.textContent).not.toContain('cyan')
})

it.each([
  [1, '@panel(label: "保留标题") {\n   @text("缺少逗号" size: lg)\n}', 2, 'syntaxHint'],
  [2, threshold + '\n@list(filter: lte(missing)) {\n  @item(label: "甲", value: 3)\n}', 2, 'filterHint'],
  [3, '@metric(label: "指标", bind: missing)', 1, 'sourceHint'],
  [4, '@text("内容", when: "missing:true")', 1, 'whenHint'],
  [5, '@grid(7)', 1, 'gridHint'],
  [6, '@slider(id: x, label: "上限", min: 5, max: 5, value: 5)', 1, 'sliderBoundsHint'],
  [7, '@progress(label: "进度", value: 3, max: 2)', 1, 'progressHint'],
  [8, '@project(1, name: 伪造)', 1, 'referenceHint'],
  [9, '@chart(kind: line, label: "趋势") {\n  @series(label: "甲", values: [1,2])\n}', 1, 'labelsHint'],
  [10, '@chart(kind: pie, label: "占比") {\n  @series(label: "甲", values: [1])\n}', 2, 'pieHint'],
  [11, threshold + '\n' + threshold, 2, 'idHint'],
  [16, '{"type":"metric","value":42}', 1, 'jsonHint'],
  ['步长', threshold.slice(0,-1) + ', step: 0)', 1, 'sliderStepHint'],
  ['初始值', threshold.replace('value: 5','value: 11'), 1, 'sliderValueHint'],
  ['数列长度', '@chart(kind: bar, label: "趋势", labels: [甲,乙]) {\n  @series(label: "甲", values: [1])\n}', 2, 'seriesHint', { expected: '2', actual: '1' }],
  ['未声明的切换状态', '@switch(label: "切换", state: missing) {\n  @option(id: a, label: "甲") {\n    @text("甲")\n  }\n  @option(id: b, label: "乙") {\n    @text("乙")\n  }\n}', 1, 'stateHint'],
  ['负扇区', '@chart(kind: pie, label: "占比") {\n  @point(label: "甲", value: -1)\n}', 2, 'pointHint'],
] as const)('诊断 %s 能定位到围栏内的具体错误行', (key, body, line, hint, params?: Record<string, string>) => {
  const host = render(body + '\n@text("邻项保留")')
  const notices = host.querySelectorAll('[data-smart-error]')
  expect(notices).toHaveLength(1)
  expect(notices[0]!.textContent).toContain(i18n.global.t('smartView.invalidLine', { line }))
  expect(notices[0]!.textContent).toContain(params ? i18n.global.t('smartView.' + hint, params) : i18n.global.t('smartView.' + hint))
  expect(host.textContent).toContain('邻项保留')
  if (key === 1) expect(host.textContent).toContain('保留标题')
  if (key === 11) expect(host.querySelectorAll('input')).toHaveLength(1)
})

it('wizard、ranking 与 checklist 省略 label 时正常渲染且 checklist 绑定计数不连锁报错', () => {
  const host = render([
    '@slider(id: w1, label: "性价比权重", min: 0, max: 10, value: 5)',
    '@slider(id: w2, label: "周期权重", min: 0, max: 10, value: 5)',
    '@wizard {',
    '  @step(id: s1, label: "第一步") {',
    '    @text("内容 1")',
    '  }',
    '  @step(id: s2, label: "第二步") {',
    '    @text("内容 2")',
    '  }',
    '}',
    '@ranking {',
    '  @criterion(id: c1, weight: w1, label: "性价比")',
    '  @criterion(id: c2, weight: w2, label: "周期")',
    '  @item("方案甲", scores.c1: 9, scores.c2: 8)',
    '}',
    '@checklist(id: ck) {',
    '  @item("买牛奶")',
    '  @item("寄快递", checked: true)',
    '}',
    '@metric("已勾选", bind: count(ck))',
  ].join('\n'))
  expect([...host.querySelectorAll('[data-smart-error]')].map(el => el.textContent)).toEqual([])
  expect(host.querySelector('.chat-smart-wizard > h4')).toBeNull()
  expect(host.querySelector('.chat-smart-ranking > h4')).toBeNull()
  expect(host.querySelector('.chat-smart-checklist > legend')).toBeNull()
  expect(host.querySelector('.chat-smart-checklist input:checked')).not.toBeNull()
  expect(host.querySelector('.chat-smart-metric')?.textContent).toContain('已勾选')
})

it('支持单行花括号短块（如 @header { @text("...") }）', () => {
  const host = render([
    '@panel(surface: soft, border: subtle) {',
    '  @header { @text("Soft 面板（示例）") }',
    '  @text("正文")',
    '}',
    '@callout(icon: check, color: success) { @text("单行提示") }',
  ].join('\n'))
  expect([...host.querySelectorAll('[data-smart-error]')].map(el => el.textContent)).toEqual([])
  expect(host.querySelector('.chat-smart-panel > header')?.textContent).toContain('Soft 面板（示例）')
  expect(host.querySelector('.smart-callout')?.textContent).toContain('单行提示')
})

it('14 和 15：列表计数可前向或后向引用，围栏间独立计行', async () => {
  const { updateListCount } = await import('@/components/common/chat/messages/smart/chatSmartLayout')
  const host = document.createElement('div')
  const metric = '@metric(label: "计数", bind: count(rows))'
  const list = '@list(id: rows) {\n  @item(label: "甲")\n}'
  host.innerHTML = sanitizeChatHtml(renderMd(fence(metric + '\n' + list + '\n@grid(7)') + '\n\n' +
    fence('@grid(7)\n' + list.slice(0,-1) + '  @item(label: "乙")\n}\n' + metric)))
  host.querySelectorAll<HTMLElement>('[data-smart-list]').forEach(updateListCount)
  expect([...host.querySelectorAll('[data-smart-aggregate] strong')].map(el => el.textContent)).toEqual(['1','2'])
  const errors = host.querySelectorAll('[data-smart-error]')
  expect(errors).toHaveLength(2)
  for (const [i, line] of [5,1].entries()) expect(errors[i]!.textContent).toContain(i18n.global.t('smartView.invalidLine', { line }))
})

it('字段表区分未知字段、缺值、类型和枚举，错误不会泄露输入或污染控件注册', () => {
  const host = render([
    '@slider(id: x, label: "甲", min: 0, max: 2, value: 1, privateField: privateText)',
    '@metric(lable: 乙, value: 9)', '@slider(id: y, label: "丙", min: 0, max: 2, value: "1")',
    '@chart(kind: unknown, label: "丁")', threshold, '@metric(label: "结果", bind: x)',
  ].join('\n'))
  expect([...host.querySelectorAll('[data-smart-error]')].map(el => el.getAttribute('data-smart-error')))
    .toEqual(['fieldHint','requiredHint','typeHint','enumHint'])
  expect(host.textContent).not.toMatch(/privateField|privateText|lable/)
  expect(host.querySelector('input')?.value).toBe('5')
  expect(host.querySelector('[data-smart-bind]')).not.toBeNull()
})

it('选项数量与多系列颜色警告按行定位，保留图表数据', () => {
  const host = render('@switch(label: "选项") {\n  @option(id: a, label: "甲") {\n    @text("内容")\n  }\n}\n@chart(kind: line, label: "趋势", labels: [甲]) {\n  @series(label: "样本", values: [5], color: cyan)\n}')
  expect(host.querySelector('[data-smart-error]')?.textContent).toContain(i18n.global.t('smartView.countHint', { field: 'option', min: 2, max: 6 }))
  expect(host.querySelector('[data-smart-warning]')?.textContent).toContain('7')
  expect(host.querySelector('[data-smart-point]')?.textContent).toContain('样本')
})

it('饼图颜色警告定位到 point，保留筛选，流式中间帧不闪出诊断', async () => {
  const body = threshold + '\n@chart(kind: pie, label: "占比", filter: gte(x)) {\n  @point(label: "甲", value: 1, color: cyan)\n  @point(label: "乙", value: 8, color: rose)\n}'
  expect(renderMdStream('```gugu-ui\n' + body + '\n')).not.toContain('data-smart-warning')
  const host = render(body)
  expect(host.querySelector('[data-smart-warning]')?.textContent).toContain('3')
  const { updateSmartViewControl } = await import('@/components/common/chat/messages/smart/chatSmartLayout')
  updateSmartViewControl(host.querySelector('input')!)
  const points = host.querySelectorAll<HTMLElement>('[data-smart-point]')
  expect([...points].map(row => row.hidden)).toEqual([true,false])
  expect(points[1]!.querySelector('[data-smart-color]')?.getAttribute('data-smart-color')).toBe('rose')
})

it('只识别括号式 DSL，旧围栏、嵌套 JSON、非法路径和重复字段不生成操作', () => {
  const legacy = dsl('{"version":1,"layout":{"type":"object","kind":"project","id":1}}')
  expect(legacy).toContain('data-smart-error="jsonHint"')
  expect(legacy).not.toContain('data-smart-objects')
  for (const lang of ['gugu-ui-dsl', 'gugu-ui-stream']) {
    const source = '```' + lang + '\n@project(1)\n'
    for (const html of [renderMd(source + '```'), renderMdStream(source)]) {
      expect(html).not.toContain('data-smart-objects')
      expect(html).toContain('<pre')
    }
  }
  for (const body of ['@file("/personal/../a")', '@project(1, id: 2)','@project(1, name: 伪造)',
    '@button(label: "执行", action: "{\"type\":\"open-object\"}")','stack {\n  project 1\n}',
    '@project(1, constructor.x: 2)','@project(1, __proto__.admin: true)','text "'+'a'.repeat(24001)+'"']) {
    expect(dsl(body)).not.toMatch(/data-smart-objects|data-smart-kind/)
  }
})

it.each([
  '@list {\n  @point(label: "错位", value: 1)\n}',
  '@chart(kind: bar, label: "错位") {\n  @item(label: "甲", value: 1)\n}',
  '@panel {\n  @primary {\n    @button(label: "错位", open: "project:1")\n  }\n}',
  '@panel {\n  @header {\n    @text("甲")\n  }\n  @header {\n    @text("乙")\n  }\n  @text("错位")\n}',
  '@project(1) {\n  @text("错位")\n}',
])('非法子项仅使所属组件失效，保留相邻正文和操作 %s', body => {
  const host = render(body + '\n@text("正常内容")\n@button(label: "正常操作", open: "project:2")')
  const line = body.includes('@header') ? 5 : 2
  expect(host.textContent).toContain(i18n.global.t('smartView.invalidLine', { line }))
  expect(host.textContent).toContain('正常内容')
  expect(host.textContent).not.toContain('错位')
  expect([...host.querySelectorAll('[data-smart-id]')].map(el => el.getAttribute('data-smart-id'))).toEqual(['2'])
})

it('状态声明错误不污染其他行，时间轴的时间与条件表达式独立', () => {
  const html = dsl('@state(active: 3)\n@timeline {\n  @item(when: "10:30", label: "开始")\n}\n@file("/personal/目录/带 空格,逗号.pdf")')
  expect(html).toContain('10:30')
  expect(html).toContain('data-smart-objects')
  expect(html).toContain(i18n.global.t('smartView.invalidLine',{line:1}))
})

it('网格内逐行隔离错误，保留其他分组和页脚，行号不回显内容', () => {
  const html = dsl(`@panel(label: "看板") {
  @header {
    @text("今日")
  }
  @grid(2) {
    @section(项目) {
      @projects([11,22])
    }
    @section(资料) {
      @file("未闭合)
      @note(3)
    }
  }
  @footer {
    @text("完成")
  }
}
`)
  expect(html).toContain(i18n.global.t('smartView.invalidLine',{line:10}))
  expect(html).not.toContain('未闭合')
  expect(html.match(/data-smart-objects/g)).toHaveLength(2)
  expect(html).toContain('今日')
  expect(html).toContain('完成')
})

it('简写支持状态、具名双栏、绑定、筛选和受限动作', () => {
  const html = dsl(`@state(more: true, mode: a)
@grid(2) {
  @stack {
    @button(label: "详情", toggle: more)
    @button(label: "进入", open: "project:2")
    @button(label: "切换", set: "mode:b")
    @slider(id: x, label: "值", min: 1, max: 10, value: 5)
  }
  @stack(when: "more:true") {
    @metric(label: "数据", bind: x, when: "mode:a")
    @list(filter: lte(x)) {
      @item(label: "记录", value: 1, url: "https://example.com/")
    }
  }
}
`)
  for (const key of ['data-smart-set','data-smart-kind','data-smart-when','data-smart-bind','https://example.com/']) expect(html).toContain(key)
  const host = document.createElement('div')
  host.innerHTML = html
  expect(host.querySelector('[data-smart-error],[data-smart-warning]')).toBeNull()
})

it('流式只提交换行后的完整编号，坏行不阻断下文', () => {
  const start = '~~~gugu-ui\n@stack {\n  @project(1'
  expect(renderMdStream(start)).not.toContain('data-smart-objects')
  const next = renderMdStream(start+'2)\n  @file("未闭合\n  @text("追加内容")\n')
  expect(next).toContain('data-smart-objects')
  expect(next).toContain('追加内容')
  expect(next).not.toMatch(/data-smart-(error|warning)/)
})

it('网页动作沿用聊天外链行为，无效地址不生成导航入口', () => {
  const host = render(`@stack {
  @button(label: "打开网页", url: "https://example.com/?a=1&b=2")
  @button(label: "无效地址", url: "javascript:alert(1)")
  @list {
    @item(label: "公开资料", url: "http://example.com/docs")
    @item(label: "普通记录", url: "https://user@example.com/")
  }
}`)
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
  const source = fence(`@list {
  @item(label: "${label}", detail: "${detail}", url: "${url}")
}`) + `\n\n来源：[示例新闻](${url})`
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
  for (const body of [
    '@button(label: "执行", action.type: submit, action.id: 12)',
    '@button(label: "执行", open: "file:12")',
    '@list(filter: lte(missing))',
  ]) {
    const host = render(body)
    expect(host.querySelector('.chat-smart-layout-view')).toBeNull()
    expect(host.textContent).toContain(i18n.global.t('smartView.invalidLine',{line:1}))
  }
})

it.each(['','@stack {\n'])('增量追加组件和收尾时保留已经编辑的输入框 %s', async prefix => {
  const { createApp, h, nextTick, ref } = await import('vue')
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  const source = ref('~~~gugu-ui\n' + prefix + '@input(inputType: text, id: draft, label: "草稿")\n')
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
    source.value += (prefix ? '  ' : '') + '@text("追加内容")\n'
    await nextTick()
    expect(host.querySelector('input')).toBe(input)
    expect(host.textContent).toContain('追加内容')
    source.value += (prefix ? '}\n' : '') + '~~~'
    presenting.value = false
    await nextTick()
    expect(host.querySelector('input')).toBe(input)
    expect(input.value).toBe('已输入')
  } finally {
    app.unmount()
  }
})

it('流式末帧新增双栏对象后无需下一条消息即可显示详情和紧凑行', async () => {
  const { createApp, h, ref, nextTick } = await import('vue')
  const { createPinia } = await import('pinia')
  const { projectAccessKey } = await import('@/api/projects')
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  const prefix = '摘要\n\n```gugu-ui\n@panel("工作台") {\n  @metric("进行中", 2)\n'
  const text = ref(prefix + '}\n```')
  const host = document.createElement('div')
  const get = vi.fn(async (id:number) => ({id,name:'项目'+id,status:'active',stages:[]}))
  const app = createApp(() => h(Citations, {html:renderMd(text.value),text:text.value,presenting:false}))
    .use(createPinia()).use(i18n).provide(projectAccessKey,{get} as any)
  app.mount(host)
  try {
    await nextTick()
    text.value = prefix + `  @grid(2) {
    @stack {
      @section(详情) {
        @project(11)
      }
    }
    @stack {
      @section(列表) {
        @projects([12,13])
      }
    }
  }
}` + '\n```'
    await vi.waitFor(() => expect(host.querySelectorAll('button[data-smart-kind="project"]')).toHaveLength(3))
    expect(host.textContent).toContain('项目13')
    expect(get).toHaveBeenCalledTimes(3)
  } finally { app.unmount() }
})

it('同一消息流式追加和重复引用合并读取，资源更新和账号切换隔离旧结果', async () => {
  const { createApp, h, ref, nextTick } = await import('vue')
  const { createPinia } = await import('pinia')
  const { useLiveStore } = await import('@/stores/live')
  const { projectAccessKey } = await import('@/api/projects')
  const { accountBoundaryEpoch } = await import('@/utils/accountBoundary')
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  const text = ref(fence(`@stack {
  @project(11)
  @project(11)
  @project(99)
}`))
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
    expect(host.querySelector('[data-smart-error],[data-smart-warning]')).toBeNull()
    return [...host.querySelectorAll<HTMLElement>('[data-smart-objects]')].map(el=>JSON.parse(el.dataset.smartObjects!).kind)
  })
  expect(kinds).toEqual(expect.arrayContaining(['event','project','file']))
})

// 复现工作台回复的布局和未声明的计数引用。业务数据和路径使用合成值。
const dashboard = `@state(more: false, mode: a)
@stack {
  @panel(label: "工作台") {
    @header {
      @text(text: "示例 · 工作台总览")
    }
    @grid(2) {
      @metric(label: "项目总数", value: 72, unit: "个")
      @metric(label: "进行中", value: 7, unit: "个")
      @metric(label: "120 天内到期", value: 10, unit: "项")
      @metric(label: "启用定时任务", value: 6, unit: "个")
    }
  }
  @grid(2) {
    @stack {
      @section(label: "重点对象 · 详情卡") {
        @grid(2) {
          @project(65)
          @project(74)
          @event(107)
          @event(108)
        }
      }
    }
    @stack {
      @section(label: "次要对象 · 紧凑列表") {
        @projects([17], density: compact)
        @notes([595], density: compact)
        @canvases([19], density: compact)
      }
    }
  }
  @section(label: "多项目进度概览") {
    @grid(2) {
      @project(78)
      @project(79)
      @project(87)
      @project(76)
    }
  }
  @section(label: "跨类型业务组合") {
    @grid(2) {
      @stack {
        @note(673)
        @sticky(691)
        @canvas(32)
      }
      @stack {
        @scheduled-task(30)
        @scheduled-task(29)
      }
      @stack {
        @client(4)
        @clients([3], density: compact)
        @skill("skill-00000000-0000-4000-8000-000000000001")
        @skills(["S12","u11"], density: compact)
      }
    }
  }
  @section(label: "文件与文件夹") {
    @grid(2) {
      @stack {
        @file("/personal/a.png")
        @files(["/personal/b.pdf","/personal/c.md"], density: compact)
      }
      @stack {
        @folder("/personal/d")
        @folders(["/personal/e"], density: compact)
      }
    }
  }
  @section(label: "交互看板") {
    @switch(label: "视图", state: mode) {
      @option(id: a, label: "总览") {
        @grid(2) {
          @progress(label: "编程数学第0段", value: 12, max: 24, unit: "条", color: info)
          @chart(kind: bar, label: "车队积分", unit: "分") {
            @point(label: "Mercedes", value: 43)
            @point(label: "McLaren", value: 25)
          }
        }
      }
      @option(id: b, label: "明细") {
        @slider(id: ptsW, label: "积分权重", min: 0, max: 10, value: 5)
        @metric(label: "当前权重", value: 5, unit: "分", bind: ptsW)
        @input(id: budget, label: "顾客预算元", inputType: number, value: 200)
        @input(id: minPrice, label: "最低档价元", inputType: number, value: 450)
        @metric(label: "预算占最低档比", unit: "%", bind: ratio(budget, minPrice))
        @checklist(id: reqFields, label: "头像类必填字段") {
          @item(label: "尺寸")
          @item(label: "用途")
          @item(label: "是否商用")
        }
        @metric(label: "已确认必填项", value: 0, unit: "项", bind: count(reqFields))
      }
    }
    @slider(id: lapGate, label: "最快圈门槛", min: 85, max: 90, value: 87)
    @metric(label: "门槛内车手", value: 5, unit: "位", bind: count(gateList))
    @list(label: "门槛内最快圈", filter: lte(lapGate)) {
      @item(label: "Ari NORTH", detail: "Mercedes", value: 85.407)
      @item(label: "Bo SOUTH", detail: "Red Bull Racing", value: 86.142)
      @item(label: "Lin WEST", detail: "McLaren", value: 86.171)
      @item(label: "Lee EAST", detail: "Mercedes", value: 86.444)
    }
  }
  @section(label: "更多") {
    @button(label: "展开更多", toggle: more)
    @stack(when: "more:true") {
      @timeline(label: "到期时间轴") {
        @item(when: "2026-12-31", label: "动画剪辑交付截止", detail: "项目 78 / 日程 107")
        @item(when: "2027-01-01", label: "示例一 截止", detail: "项目 70")
        @item(when: "2027-02-14", label: "示例二 分镜脚本", detail: "项目 79 / 日程 108")
      }
    }
  }
}`

it('工作台的 多层布局只报告缺失的列表 ID，十种对象和其他交互不受影响', async () => {
  const { parseObjectBlock } = await import('@/components/common/chat/messages/smart/objectBlock')
  const host = document.createElement('div')
  host.innerHTML = dsl(dashboard)
  const notices = host.querySelectorAll('[data-smart-error],[data-smart-warning]')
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
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  // 对象授权读取单独验证，交互挂载时不访问业务接口。
  const source = dashboard.replace('@list(label: "门槛', '@list(id: gateList, label: "门槛')
  const body = source.slice(source.indexOf('  @section(label: "交互看板"'))
  const text = '```gugu-ui\n@state(more: false, mode: a)\n@stack {\n' + body + '\n```'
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
    expect(host.querySelector('[data-smart-error],[data-smart-warning]')).toBeNull()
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
  const { updateListCount } = await import('@/components/common/chat/messages/smart/chatSmartLayout')
  const host = document.createElement('div')
  host.innerHTML = dsl(`@metric(label: "总数", bind: count(rows))
@metric(label: "合计", bind: sum(rows))
@metric(label: "比例", bind: ratio(x, y))
@list(id: rows) {
  @item(label: "甲")
  @item(label: "乙")
}
`)
  updateListCount(host.querySelector<HTMLElement>('[data-smart-list]')!)
  expect(host.querySelector('strong span')?.textContent).toBe('2')
  expect(host.textContent).toContain(i18n.global.t('smartView.sumHint'))
  expect(host.textContent).toContain(i18n.global.t('smartView.sourceHint'))
})

it('分区标题错误保留子项，条件错误不展开，重复列表 id 不覆盖首个来源', () => {
  const html = dsl('@section(label: "未闭合) {\n  @text("完好")\n}\n@stack(when: "bad:true") {\n  @text("不可见")\n}\n@list(id: rows) {\n  @item(label: "甲")\n}\n@list(id: rows) {\n  @item(label: "乙")\n}')
  expect(html).toContain('完好')
  expect(html).not.toContain('不可见')
  expect(html).toContain('甲')
  expect(html).not.toContain('乙')
  expect(html).toContain('data-smart-warning="layout"')
  for (const key of ['whenHint','idHint']) expect(html).toContain(i18n.global.t('smartView.'+key))
})

it('增强视图在 Markdown 清洗后保留结构、逻辑引用及可读数据', () => {
  const host = render(`@hero(surface: card, border: subtle, padding: sm, radius: lg) {
  @image(src: "/personal/封面.png", alt: "海岸")
  @row(gap: xs, align: center) {
    @avatar(label: "小北")
    @badge(label: "待确认", color: amber)
    @icon(name: calendar-blank)
  }
  @divider
  @callout(icon: clock, color: warning) {
    @text(text: "注意 <script>", size: xl, weight: bold)
  }
  @grid(2) {
    @ring(label: "完成率", value: 75, unit: "%")
    @chart("净增", kind: line, compact: true, span: 2) {
      @point("甲", -2)
      @point("乙", 0)
      @point("丙", 2)
    }
  }
  @collapse(label: "明细") {
    @table(columns: [工序,数量]) {
      @row(values: ["<img src=x>",3])
    }
  }
}`)
  expect(host.querySelector('[data-smart-error]')).toBeNull()
  expect(host.querySelector('[role=meter]')?.getAttribute('aria-valuenow')).toBe('75')
  expect(host.querySelectorAll('[data-smart-compact] [data-smart-point]')).toHaveLength(3)
  expect(host.querySelector('.smart-collapse summary')?.textContent).toContain('明细')
  expect(host.querySelector('td')?.textContent).toBe('<img src=x>')
  expect(host.querySelector('img,script')).toBeNull()
  expect(host.querySelector('[data-smart-objects]')?.getAttribute('data-smart-objects')).toContain('/personal/封面.png')
})

it('已移除的分栏不能恢复旧操作，后续内容仍然可读', () => {
  const host = render(`@split("3:2") {
  @primary {
    @button("旧按钮", open: "project:1")
  }
  @secondary {
    @note(2)
  }
}
@text("后续内容")`)
  expect(host.querySelector('[data-smart-error]')).not.toBeNull()
  expect(host.querySelector('button,[data-smart-objects],[data-columns="2"]')).toBeNull()
  expect(host.textContent).toContain('后续内容')
})

it.each(['', '(1)', '(3)', '(4)', '(0)', '("2")'])('未显式选择双列的网格 %s 安静纵排', args => {
  const host = render(`@grid${args} {
  @metric("一",1)
  @metric("二",2)
}`)
  expect(host.querySelector('[data-columns="2"],[data-smart-warning],[data-smart-error]')).toBeNull()
  expect(host.querySelectorAll('[data-columns="1"] > .chat-smart-metric')).toHaveLength(2)
})

it('补位使用实际高度，跨列后重新从左开始，保留小数像素', () => {
  const cards = [100,30.5,20,10,50].map((height,i)=>({height,full:i===3}))
  expect(packSmartCards(cards,8)).toEqual([
    {column:'1',top:0}, {column:'2',top:0}, {column:'2',top:38.5},
    {column:'1 / -1',top:108}, {column:'1',top:126},
  ])
})

it('布局警告不破坏合法样式、对象隔离和条件校验', () => {
  const host = render(`@panel(height: badHeight) {
  @grid(7, gap: huge, padding: sm) {
    @text("保留", span: 4, size: large)
    @project(1, radius: 999)
    @file("/personal/../bad", gap: unknown)
    @button("禁止", url: "javascript:alert(1)", size: unknown)
    @text("不可见", when: "missing:true", gap: huge)
  }
}`)
  expect(host.querySelector('[data-columns="1"][data-ui-padding="sm"]')?.textContent).toContain('保留')
  expect(host.querySelectorAll('[data-smart-objects]')).toHaveLength(1)
  expect(host.querySelector('[data-smart-objects]')?.getAttribute('data-smart-objects')).not.toContain('radius')
  expect(host.innerHTML).not.toMatch(/不可见|javascript:|badHeight|huge/)
  expect(host.querySelector('[data-smart-action],[data-ui-span],[data-ui-gap]')).toBeNull()
  expect(host.querySelectorAll('[data-smart-error]').length).toBeGreaterThanOrEqual(3)
})

it.each([
  '@text("a", surface: "#fff")', '@text("a", padding: 12px)', '@text("a", weight: 999)',
  '@text("a", align: left)', '@text("a", size: 9xl)', '@text("a", radius: 999)', '@text("a", gap: huge)',
  '@text("a", border: red)', '@grid(2) {\n  @text("a", span: 3)\n}',
])('无效展示参数只忽略样式 %s', input => {
  const host = render(input)
  expect(host.querySelector('.chat-smart-text')?.textContent).toBe('a')
  expect(host.querySelector('[data-smart-warning="layout"]')).toBeNull()
  expect(host.querySelector('[data-smart-error]')).toBeNull()
})

it.each([
  '@ring(label: "a", value: 110)',
  '@sparkline(values: [1,2])',
  '@chart("分布", kind: pie, compact: true) {\n  @point("甲", 1)\n}',
  '@chart("趋势", kind: line, compact: "true") {\n  @point("甲", 1)\n}',
  '@table(columns: [a,b]) {\n  @row(values: [1])\n}', '@icon(name: unknown)',
  '@image(src: "https://example.com/a.png", alt: "a")', '@image(src: "/personal/../x.png", alt: "a")',
  '@image(src: "/personal/a.html", alt: "a")',
])('局部隔离无效样式、数据和图片来源 %s', input => {
  const host = render(input + '\n@text("保留后续内容")')
  expect(host.querySelector('[data-smart-error]')).not.toBeNull()
  expect(host.textContent).toContain('保留后续内容')
  expect(host.querySelector('img,[data-smart-objects]')).toBeNull()
})

it('图片和文件合并计数，跨列信息不进入业务引用', () => {
  const host = render(`@grid(2) {
  @projects([${Array.from({length:30},(_,i)=>i+1)}], span: 2)
}
@image(src: "/personal/封面.png", alt: "封面")`)
  expect(host.querySelectorAll('[data-smart-objects]')).toHaveLength(1)
  expect(host.querySelector('[data-smart-error]')?.getAttribute('data-smart-error')).toBe('limitHint')
})

it('双列中保持原始顺序，跨列只作用于直接子项', () => {
  const host = render(`@grid(2) {
  @note(1)
  @stack(span: 2) {
    @text("单列", span: 2)
  }
  @note(2)
}`)
  const grid = host.querySelector('[data-columns="2"]')!
  expect(grid.children).toHaveLength(3)
  expect(grid.children[1]?.getAttribute('data-ui-span')).toBe('2')
  expect(host.querySelectorAll('[data-ui-span]')).toHaveLength(1)
})

it('括号和花括号决定分组，模板按值展开，常量与参数不跨围栏', () => {
  const host = render(`#let tone = teal
#let stat(name, n) = {
  @metric(name, n, color: tone)
}
@grid(2)
{
#stat("甲, (已完成)", 3)
    #stat("乙", 5)
}`)
  expect(host.querySelector('[data-smart-error]')).toBeNull()
  expect(host.querySelectorAll('[data-smart-color="teal"]')).toHaveLength(2)
  expect(host.textContent).toContain('甲, (已完成)')
  expect(host.textContent).toContain('5')
  expect(render('#stat("甲", 1)').querySelector('[data-smart-error]')).not.toBeNull()
})

it('模板不执行文本、不允许递归，不绕过对象权限和引用上限', () => {
  const host = render(String.raw`#let caption(name) = {
  @text(name)
}
#caption("标题\n@project(42)")
#let loop(x) = {
  #loop(x)
}
#loop(2)
#let ref(path) = {
  @file(path)
}
#ref("/personal/../secret")
@text("保留下一项")`)
  expect(host.querySelectorAll('[data-smart-error]')).toHaveLength(2)
  expect(host.querySelector('[data-smart-objects]')).toBeNull()
  expect(host.textContent).toContain('保留下一项')
  const overflow = render(`#let batch() = {
  @projects([${Array.from({length:16},(_,i)=>i+1)}])
}
#batch()
#batch()`)
  expect(overflow.querySelector('[data-smart-error="limitHint"]')).not.toBeNull()
})

it('不接受缩进协议、未配对的块和未授权调用，文本误写到列表数值时提示修法', () => {
  for (const input of ['stack\n  project 1','@panel {\n@project(1)', '@metric("统计", bind: run(x))',
    '@list(filter: gte(value, x)) {\n@item("甲", value: 1)\n}', '@project(1, id: 2)']) {
    const host = render(input)
    expect(host.querySelector('[data-smart-error]')).not.toBeNull()
    expect(host.querySelector('[data-smart-objects]')).toBeNull()
  }
  const list = render('@list {\n@item("邮件", value: "已提交")\n}')
  expect(list.querySelector('[data-smart-error="rowValueHint"]')?.textContent).toContain('detail')
})

it('装饰图标只映射受控别名，未知图标保留正文和操作，独立图标给出修正建议', () => {
  const body = `@callout(icon: success, color: success) {
  @text("SMTP 已提交")
}
@icon("error")
@callout(icon: notKnown, color: cyan) {
  @text("收件箱未确认")
}
@button("打开", icon: bad, variant: icon, open: "project:11")
@icon("notKnown")`
  const host = render(body)
  expect(host.querySelector('.smart-callout [data-smart-icon="check"]')).not.toBeNull()
  expect(host.querySelector('[data-smart-icon="warning"]')).not.toBeNull()
  expect(host.textContent).toContain('SMTP 已提交')
  expect(host.textContent).toContain('收件箱未确认')
  expect(host.querySelector('[data-smart-id="11"]')?.textContent).toContain('打开')
  expect(host.querySelectorAll('[data-smart-warning~="icon"]')).toHaveLength(2)
  const merged = host.querySelector('[data-smart-warning~="color"][data-smart-warning~="icon"]')
  expect(merged?.querySelector('summary')?.title).toBe(i18n.global.t('smartView.styleAdjusted'))
  expect(merged?.textContent).toContain('teal')
  expect(merged?.textContent).toContain('check')
  expect(host.querySelectorAll('[data-smart-warning]')).toHaveLength(2)
  expect(host.querySelector('[data-smart-error="iconHint"]')?.textContent).toContain('check')
  expect(host.innerHTML).not.toContain('notKnown')
  expect(renderMdStream('```gugu-ui\n'+body+'\n')).not.toContain('data-smart-warning')
})

it('连续对象行保持独立，指标组不改变正文列数', () => {
  const host = render(`@row {
  @note(1)
  @note(2)
}
@row {
  @note(3)
}
@row {
  @metric("一",1)
  @metric("二",2)
}`)
  expect(host.querySelectorAll('.smart-inline')).toHaveLength(3)
  expect(host.querySelectorAll('[data-smart-objects]')).toHaveLength(3)
  expect(host.querySelector('[data-columns="2"]')).toBeNull()
})

it.each([
  [`@grid(2) {
  @section("重判") {
    @item("范围", value: 1, detail: "与约定一致")
    @item("资源", value: 1, detail: "需要核对")
  }
  @section("实测结论") {
    @item("样本甲", value: 1, detail: "已验证")
    @item("样本乙", value: 1, detail: "待确认")
  }
}`, [2,2], 0],
  [`@grid(2) {
  @metric("达标", 8, unit: "项")
  @metric("待核对", 2, unit: "项")
  @metric("新增", 1, unit: "个")
}
@section("已验证达标") {
  @item("续聊", value: 1, detail: "标识不变")
  @item("历史", value: 1, detail: "保留上轮结果")
  @item("追问", value: 1, detail: "已处理")
}
@section("未达标") {
  @item("场景甲", value: 1, detail: "待核对")
  @item("场景乙", value: 1, detail: "待复查")
}`, [3,2], 3],
] as const)('两条分区回写样例保留全部标题、指标和明细 %#', (body,counts,metrics)=>{
  const host = render(body)
  expect(host.querySelector('[data-smart-error]')).toBeNull()
  expect(host.querySelectorAll('.chat-smart-metric')).toHaveLength(metrics)
  expect(Array.from(host.querySelectorAll('section h4'), h=>h.textContent)).toEqual(
    Array.from(body.matchAll(/@section\("([^"]+)"\)/g), m=>m[1]))
  expect(Array.from(host.querySelectorAll('ul'), ul=>ul.children.length)).toEqual(counts)
  expect(Array.from(host.querySelectorAll('li'), li=>li.textContent)).toEqual(
    Array.from(body.matchAll(/@item\("([^"]+)", value: 1, detail: "([^"]+)"\)/g), m=>m[1]!+m[2]!))
})

it('顶层与堆栈分段合并普通条目，保留显式列表、控件、转义和警告', ()=>{
  const body = `@item("甲", open: "project:2")
@item("乙", detail: "<script>示例</script>", icon: bogus)
@text("中间")
@stack {
  @item("丙")
  @list("显式") {
    @item("丁")
  }
  @item("戊")
  @item("己")
}`
  const host = render(body)
  expect(Array.from(host.querySelectorAll('ul'), ul=>ul.children.length)).toEqual([2,1,1,2])
  expect(host.querySelector('script')).toBeNull()
  expect(host.querySelector('[data-smart-id="2"]')?.textContent).toBe('甲')
  expect(host.querySelector('[data-smart-warning]')?.textContent).toContain('2')
  expect(host.textContent).toContain('中间')
  expect(renderMdStream('```gugu-ui\n'+body+'\n')).not.toContain('data-smart-error')
  expect(render(Array.from({length:31},()=> '@item("超限")').join('\n')).querySelector('[data-smart-error="countHint"]')).not.toBeNull()
})

it.each([
  ['@item("时间", when: "明日")','@timeline'], ['@item("阶段", status: done)','@timeline'],
  ['@item("勾选", checked: false)','@checklist'], ['@item("评分", scores.a: 1)','@ranking'],
  ['@item("误用", value: "说明")','detail'], ['@item("嵌套") {\n@text("隐藏")\n}','detail'],
  ['@point("甲", 1)','@chart'], ['@series("线", [1,2])','@chart'], ['@option("甲", id: a)','@switch'],
  ['@step("甲", id: a)','@wizard'], ['@criterion("甲", id: a)','@ranking'], ['@row(values: ["甲"])','@table'],
])('错误条目定位原行并提示修法，保留同一分区的正常兄弟 %s',(bad,target)=>{
  const host = render(`@section("测试") {\n@item("之前")\n${bad}\n@item("之后")\n}`)
  const error = host.querySelector('[data-smart-error]')!
  expect(error.textContent).toContain(i18n.global.t('smartView.invalidLine',{ line:3 }))
  expect(error.textContent).toContain(target)
  expect(Array.from(host.querySelectorAll('li'),li=>li.textContent)).toEqual(['之前','之后'])
})
it('网格不猜测列表分组，错误指向列表容器，保留其他单元',()=>{
  const host = render('@grid(2) {\n@item("错误")\n@metric("正确", 9)\n}')
  const message = host.querySelector('[data-smart-error]')!.textContent
  for (const hint of ['@grid','@item','@list']) expect(message).toContain(hint)
  expect(host.textContent).toContain('正确')
  expect(render('@point("甲", 1)').textContent).toContain('@chart')
})

it('顺序流容器内连续的裸 @item 自动成列表，按单元格排布的 @grid 仍要求显式 @list', () => {
  // 防止模型把「裸 @item 即成列表」推广到折叠区、纵排容器和切换选项时整块报错。
  const flow = render(`@collapse("更多") {
  @item("甲", detail: "说明甲")
  @item("乙")
}
@grid(2) {
  @stack {
    @item("丙")
  }
  @stack {
    @collapse("折叠") {
      @item("丁")
    }
  }
}
@state(mode: a)
@switch("分类", state: mode) {
  @option("一", id: a) {
    @item("戊")
  }
  @option("二", id: b) {
    @item("己")
  }
}`)
  expect([...flow.querySelectorAll('[data-smart-error]')].map(el => el.textContent)).toEqual([])
  expect(flow.querySelector('details.smart-collapse')?.querySelectorAll('li')).toHaveLength(2)
  for (const name of ['丙', '丁', '戊']) expect(flow.textContent).toContain(name)
  const grid = render(`@grid(2) {
  @item("庚")
}`)
  expect(grid.querySelectorAll('[data-smart-error]').length).toBeGreaterThan(0)
})

it('叶子容器内无法解析的子项行只被省略并提示，其余子项照常渲染', () => {
  // 防止模型漏写括号的一行（如 @item="标题"）让整条时间线、列表连同正确条目一起消失。
  const host = render(`@timeline {
  @item("甲", when: "1/1")
  @item="乙", when: "1/2")
  @item("丙", when: "1/3")
}`)
  expect(host.querySelector('[data-smart-error]')).toBeNull()
  expect(host.querySelectorAll('[data-smart-warning="row"]')).toHaveLength(1)
  expect(host.querySelector('[data-smart-warning="row"]')?.textContent).toContain('3')
  expect(host.querySelectorAll('li')).toHaveLength(2)
  expect(host.textContent).toContain('丙')
})

it('带筛选的列表中缺数值的子项被省略并说明原因，筛选控件和其余子项保留', () => {
  const host = render(`@slider(id: x, label: "上限", min: 0, max: 10, value: 5)
@list(filter: lte(x)) {
  @item(label: "甲", value: 1)
  @item(label: "乙")
}`)
  expect(host.querySelector('[data-smart-error]')).toBeNull()
  const notice = host.querySelector('[data-smart-warning="row"]')!
  expect(notice.textContent).toContain(i18n.global.t('smartView.rowValueHint'))
  expect(host.querySelectorAll('input')).toHaveLength(1)
  expect(host.querySelectorAll('li')).toHaveLength(1)
})

it('支持任意合法 Remix Icon 名称按需异步加载，并拒绝非法名称与不存在的图标', async () => {
  const { loadSmartRemixIcon, resolveSmartIcon, toRemixExportName } = await import('../../src/shared/components/common/chat/messages/smart/smartIcons')
  expect(resolveSmartIcon('ri-rocket-line')).toBe('ri-rocket-line')
  expect(resolveSmartIcon('ri-not-a-real-icon-999')).toBe('ri-not-a-real-icon-999')
  expect(resolveSmartIcon('ri-bad!')).toBeUndefined()
  expect(resolveSmartIcon('unregistered')).toBeUndefined()
  expect(toRemixExportName('ri-map-pin-2-line')).toBe('RiMapPin2Line')
  expect(await loadSmartRemixIcon('ri-rocket-line')).toBeDefined()
  expect(await loadSmartRemixIcon('ri-not-a-real-icon-999')).toBeUndefined()
  expect(await loadSmartRemixIcon('ri-bad!')).toBeUndefined()
})

it('同一复测面板共享标题、说明和图标，表格与列表不会因标题丢失', () => {
  const host = render(`@panel("复测", detail: "面板说明", icon: check) {
  @grid(2) {
    @stack {
      @table("通过项", detail: "表格说明", icon: check, columns: ["编号","平台","检查","数量"]) {
        @row(values: ["A","甲","通过",3])
        @row("B","乙","通过",2)
      }
      @list("待核对", detail: "列表说明", icon: check) {
        @item("复现", detail: "记录")
      }
    }
    @stack {
      @chart("分布", kind: pie, detail: "图表说明", icon: check) {
        @point("甲",3)
        @point("乙",2)
      }
    }
  }
  @collapse("详情", detail: "折叠说明", icon: check) {
    @section(label: "分区", detail: "分区说明", icon: check) {
      @text("正文")
    }
  }
}`)
  expect(host.querySelector('[data-smart-error],[data-smart-warning]')).toBeNull()
  expect([...host.querySelectorAll('.smart-heading-detail')].map(el => el.textContent))
    .toEqual(['面板说明','表格说明','列表说明','图表说明','折叠说明','分区说明'])
  expect(host.querySelectorAll('.smart-heading [data-smart-icon="check"]')).toHaveLength(6)
  expect(host.querySelector('caption')?.textContent).toContain('通过项')
  expect(host.querySelectorAll('tbody tr')).toHaveLength(2)
  expect(host.querySelectorAll('td[data-numeric]')).toHaveLength(2)
  expect(host.querySelector('.chat-smart-rows')?.textContent).toContain('复现')
})

it('错行只产生可展开的局部诊断，合法表格、图表和列表条目按原序保留', () => {
  const host = render(`@table("核对", columns: [项目,数量]) {
  @row("甲",1)
  @row(values: ["invalidPayload"])
  @row("乙",2)
}
@list("范围") {
  @item("正常项")
  @item("非法项", value: "invalidPayload")
}
@chart("数量", kind: bar) {
  @point("正常值",4)
  @point("忽略", "invalidPayload")
}`)
  expect([...host.querySelectorAll('tbody tr')].map(el=>el.textContent)).toEqual(['甲1','乙2'])
  expect(host.querySelectorAll('.chat-smart-rows > li')).toHaveLength(1)
  expect(host.querySelectorAll('[data-smart-point]')).toHaveLength(1)
  expect(host.innerHTML).not.toContain('invalidPayload')
  const warnings = host.querySelectorAll('details[data-smart-warning="row"]')
  expect(warnings).toHaveLength(3)
  const summary = warnings[0]!.querySelector('summary')!
  expect(summary.textContent).toContain(i18n.global.t('smartView.contentLost'))
  expect(warnings[0]!.textContent).toContain(i18n.global.t('smartView.columnsHint',{expected:'2',actual:'1'}))
  expect(summary.getAttribute('aria-label')).toBe(summary.title)
  expect(warnings[0]!.hasAttribute('open')).toBe(false)
  summary.click()
  expect(warnings[0]!.hasAttribute('open')).toBe(true)
})

it('展示降级不能漏出隐藏内容、注入属性或接受旧表格位置参数', () => {
  const host = render(`@grid("invalidPayload") {
  @chart(42, kind: bar, detail: "<img onerror=bad>") {
    @point("正常",2)
  }
}
@table([甲,乙]) {
  @row(1,2)
}
@list("保密", when: "missing:true", height: regular) {
  @item("不可出现")
}
@collapse(label: 42) {
  @text("可读")
}`)
  expect(host.innerHTML).not.toMatch(/invalidPayload|不可出现/)
  expect(host.querySelector('img,table')).toBeNull()
  expect(host.querySelector('[data-smart-chart]')?.textContent).toContain('<img onerror=bad>')
  expect(host.querySelector('.smart-collapse summary')?.textContent).toBe(i18n.global.t('smartView.detailsLabel'))
  expect(host.textContent).toContain('可读')
})

it('图表与短指标默认纵排并保留阅读顺序，条件隐藏的指标不参与重排', () => {
  const chart = '@chart("分布", kind: bar) {\n  @point("甲", 2)\n}'
  const metrics = '@metric("通过", 2)\n@metric("待确认", 1)'
  for (const body of [chart+'\n'+metrics, metrics+'\n'+chart]) {
    const host = render(body)
    const group = host.querySelector('[data-columns="1"]')!
    expect(group.querySelectorAll('.chat-smart-metric')).toHaveLength(2)
    expect(group.firstElementChild?.matches('figure')).toBe(body.startsWith('@chart'))
  }
  const hidden = render('@state(show: false)\n'+chart+'\n@metric("通过", 2, when: "show:true")')
  expect(hidden.querySelector('[hidden] .chat-smart-metric')).not.toBeNull()
  expect(hidden.querySelector('[data-columns="2"]')).toBeNull()
})

it('文字组件共享行内格式，保留署名、配色和字号，代码中的标记不展开', () => {
  const host = render(`@title("**交付**进度", size: xl, weight: bold)
@text("*校对* ~~初稿~~ ==今日== \`==原文==\` [详情](https://example.org/report)")
@hint("核对 **日期**")
@quote("保留 *暖光*", source: "策展人", color: teal)
@highlight("已确认", color: sage)`)
  expect(host.querySelector('[data-smart-error],[data-smart-warning]')).toBeNull()
  expect(host.querySelector('[data-ui-size="xl"] strong')?.textContent).toBe('交付')
  expect(host.querySelector('del')?.textContent).toBe('初稿')
  expect(host.querySelector('code')?.textContent).toBe('==原文==')
  expect(host.querySelector('a')?.getAttribute('href')).toBe('https://example.org/report')
  expect(host.querySelector('.is-hint strong')?.textContent).toBe('日期')
  expect(host.querySelector('blockquote em')?.textContent).toBe('暖光')
  expect(host.querySelector('blockquote cite')?.textContent).toBe('策展人')
  expect(Array.from(host.querySelectorAll('mark'), el => el.textContent)).toEqual(['今日','已确认'])
  expect(host.querySelector('[data-smart-color="sage"] mark')).not.toBeNull()
})

it('行内格式不加载图片、不解析 HTML、不生成内部操作链接或含凭据的链接', () => {
  const host = render(`@text("<img src=x onerror=alert(1)> ![图](https://example.org/a) [脚本](javascript:alert(1)) [本地](#local-file/x) [用户](https://user@example.org/) https://example.org")
@quote("<b>正文</b>", source: "<a>署名</a>")`)
  expect(host.querySelector('a,img,b,[onerror],[data-smart-error]')).toBeNull()
  expect(host.textContent).toContain('<b>正文</b>')
  expect(host.querySelector('cite')?.textContent).toBe('<a>署名</a>')
})

it('旧文字 variant 逐项报错，不影响按钮的 variant 和相邻正文', () => {
  const host = render(`@text("旧标题", variant: title)
@text("旧提示", variant: hint)
@text("旧正文", variant: body)
@button("详情", variant: tile, url: "https://example.org/")
@text("新正文")`)
  expect(host.querySelectorAll('[data-smart-error]')).toHaveLength(3)
  expect(host.querySelector('a')?.textContent).toContain('详情')
  expect(host.textContent).toContain('新正文')
})

it('短时间线默认可横排，纵排指令、长文和超量节点保持纵向，标题与日期不丢失', () => {
  function timeline(n: number, orientation = 'auto', detail = '展厅') {
    const body = Array.from({length:n}, (_,i) => `  @item("评审${i}", when: "周五", detail: "${detail}")`)
    const view = render([`@timeline("计划", orientation: ${orientation}) {`, ...body, '}'].join('\n'))
    expect(view.querySelectorAll('li')).toHaveLength(n)
    expect(view.textContent).toContain('周五')
    return view.querySelector<HTMLElement>('.chat-smart-timeline')!.dataset.smartOrientation
  }
  expect(timeline(1)).toBe('vertical')
  expect(timeline(2)).toBe('horizontal')
  expect(timeline(5)).toBe('horizontal')
  expect(timeline(6)).toBe('vertical')
  expect(timeline(3, 'vertical')).toBe('vertical')
  expect(timeline(3, 'auto', '详细交付说明'.repeat(8))).toBe('vertical')
  expect(timeline(3, 'horizontal', '详细交付说明'.repeat(8))).toBe('horizontal')
})

it('双列仅释放独立尾项，显式样式和条件内的里程碑保持归属', () => {
  for (const params of ['', '(surface: card)', '(when: "more:true")']) {
    const view = render(`@state(more: false)
@grid(2) {
  @text("简介")
  @stack${params} {
    @text("安排")
    @timeline("计划") {
      @item("出发", when: "周一")
      @item("到达", when: "周二")
    }
  }
}`)
    const dates = view.querySelector('.chat-smart-timeline')!
    expect(dates.textContent).toContain('到达')
    expect(dates.parentElement!.dataset.columns).toBe(params ? '1' : '2')
    expect(dates.matches('[data-columns="2"] > [data-ui-span="2"]')).toBe(!params)
  }
})

it('流式追加换算组时保留已编辑的数字、焦点和选项，收尾不重建控件', async () => {
  const { createApp, h, nextTick, ref } = await import('vue')
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  const source = `~~~gugu-ui
@grid(2) {
  @text("总览")
  @stack {
    @text("进度")
    @input("完成", id: done, inputType: number, value: 2)
    @input("总数", id: total, inputType: number, value: 10)
    @metric("完成率", bind: ratio(done,total), unit: "%")
    @switch("视图") {
      @option("进度", id: first) {
        @text("初始视图")
      }
      @option("说明", id: second) {
        @text("已选视图")
      }
    }
  }
}
`
  const presenting = ref(true)
  const prefix = ref(source.slice(0, source.indexOf('    @metric')))
  const host = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(Citations, {
    html: presenting.value ? renderMdStream(prefix.value) : renderMd(source + '~~~'),
    text: presenting.value ? prefix.value : source + '~~~', presenting: presenting.value,
  }) }).use(i18n)
  app.mount(host)
  try {
    const input = host.querySelector('input')!
    input.value = '7'
    input.focus()
    prefix.value = source
    await nextTick()
    expect(host.querySelector('.smart-ratio input')).toBe(input)
    expect(document.activeElement).toBe(input)
    host.querySelector<HTMLButtonElement>('[data-smart-choice="second"]')!.click()
    presenting.value = false
    await nextTick()
    expect(host.querySelector('input')?.value).toBe('7')
    expect(document.activeElement).toBe(input)
    expect(host.textContent).toContain('70%')
    expect(host.querySelector('[data-smart-panel]:not([hidden])')?.textContent).toContain('已选视图')
  } finally {
    app.unmount()
    host.remove()
  }
})

it('未知多层容器恢复四区十七项，保留原序，不解释比例或注册列表', () => {
  const groups = [4,6,4,3].map((count,i) => [
    `@section("主题${i}") {`, `@list(id: group${i}) {`,
    ...Array.from({length:count},(_,j)=>`@item("记录${i}-${j}", detail: "说明")`), '}', '}',
  ].join('\n'))
  const source = `@panel {
@header {
@row {
@stack {
@text("概览")
}
@metric("发射",99)
@metric("企业",4100)
@metric("芯片",300)
}
}
@split("60:40") {
@primary {
${groups.slice(0,2).join('\n')}
}
@secondary {
${groups.slice(2).join('\n')}
}
}
}`
  const host = render(source)
  expect(host.querySelectorAll('.smart-metrics > .chat-smart-metric')).toHaveLength(3)
  expect(host.querySelectorAll('.chat-smart-section')).toHaveLength(4)
  expect(host.querySelectorAll('li')).toHaveLength(17)
  expect([...host.querySelectorAll('li')].at(-1)?.textContent).toContain('记录3-2')
  expect(host.querySelector('[data-columns="2"],[data-smart-list],[data-smart-error]')).toBeNull()
  expect(host.querySelectorAll('details')).toHaveLength(1)
  expect(host.querySelector('summary')?.title).toBe(i18n.global.t('smartView.layoutRecovered'))
  expect(renderMdStream(fence(source).slice(0,-3))).not.toContain('data-smart-warning')
})

it('未知包装只恢复静态内容，不提升状态、条件、链接、对象和操作', () => {
  const source = `@unknown("privateValue") {
@box {
@text("[静态](https://example.org)")
@project(1)
@file("/personal/demo")
@image(src: "/personal/demo.png", alt: "示例")
@item("操作", open: "project:1")
@button("跳转", url: "https://example.org")
@slider("控制",id:x,min:0,max:10,value:1)
@metric("绑定", bind:x)
@state(x:true)
@hidden(when: "x:true") {
@text("隐藏正文")
}
@option("条件项") {
@text("隐藏选项")
}
}
}
@text("后文")`
  for (const html of [dsl(source),renderMdStream(fence(source).slice(0,-3))]) {
    const host = document.createElement('div')
    host.innerHTML = html
    expect(host.textContent).toContain('静态')
    expect(host.textContent).toContain('后文')
    expect(host.innerHTML).not.toMatch(/privateValue|隐藏正文|隐藏选项/)
    expect(host.querySelector('input,a,button,[data-smart-objects],[data-smart-state],[data-smart-kind]')).toBeNull()
  }
  expect(render(source).querySelector('summary')?.textContent).toContain(i18n.global.t('smartView.contentLost'))
})

it('静态指标按连续区间分组，显式布局和绑定中断分组', () => {
  const host = render(`@metric("甲",1)
@metric("乙",2)
@slider("选择",id:x,min:0,max:10,value:1)
@metric("联动",bind:x)
@metric("丙",3)
@metric("丁",4,span:2)
@grid(2) {
@metric("戊",5)
@metric("己",6)
}`)
  expect(host.querySelectorAll('.smart-metrics')).toHaveLength(1)
  expect(host.querySelectorAll('.smart-metrics > .chat-smart-metric')).toHaveLength(2)
  expect(host.querySelectorAll('.chat-smart-metric')).toHaveLength(7)
})

it('未知容器中静态图表和表格仍须校验，越界和筛选分支整组隔离', () => {
  const host = render(`@unknown {
  @chart("统计", kind: bar) {
    @point("正常值",3)
  }
  @table(columns: ["项","数量"]) {
    @row("有效",2)
    @row("缺列")
  }
  @chart("条件图",kind: bar,filter: gte(x)) {
    @point("不可见",4)
  }
  @box {
    ${Array.from({length:25},()=> '@text("越界")').join('\n')}
  }
  @text("末尾")
}`)
  expect(host.querySelectorAll('[data-smart-point]')).toHaveLength(1)
  expect(host.querySelectorAll('tbody tr')).toHaveLength(1)
  expect(host.textContent).toContain('有效')
  expect(host.textContent).toContain('末尾')
  expect(host.textContent).not.toMatch(/缺列|条件图|不可见|越界/)
  expect(host.querySelector('[data-smart-filter]')).toBeNull()
})

it('同一组尺寸按空间选择对齐、补位或跨列，优先遵守可读宽度和固定跨度', () => {
  const card = (height:number, wideHeight=height) => ({height,wideHeight,minWidth:300,preferredWidth:360})
  expect(planLayout([card(100),card(100),card(90),card(90)],900,8).mode).toBe('rows')
  expect(planLayout([card(300),card(80),card(80),card(80)],900,8).mode).toBe('packed')
  expect(planLayout([card(550,280),card(120)],1000,8).full).toEqual([true,true])
  expect(planLayout([card(100),card(100),card(150,75)],1000,8).full).toEqual([false,false,true])
  expect(planLayout([card(40),card(40),{...card(60),minWidth:500}],900,8).full[2]).toBe(true)
  expect(planLayout([card(40),{...card(40),span:2},card(40)],900,8).full[1]).toBe(true)
  expect(planLayout([card(100),card(100)],719,8).mode).toBe('single')
  expect(planLayout([card(101),card(100),card(90),card(90)],900,8,'rows').mode).toBe('rows')
})

it('同一分区的独立对象自动分列，正文、条件、面板和显式单列不被穿透', () => {
  const content = '@project(1)\n@event(2)'
  const view = render(`@section("概览") {
@text("安排")
${content}
@hint("相关资料")
@panel("附件") {
${content}
}
@grid(1) {
${content}
}
}`)
  expect(view.querySelectorAll('[data-columns="2"]')).toHaveLength(1)
  expect(view.querySelectorAll('[data-columns="2"] [data-smart-objects]')).toHaveLength(2)
  expect(view.querySelectorAll('[data-smart-objects]')).toHaveLength(6)
  const hidden = render(`@state(more: false)
@grid(2) {
@text("已公开")
@stack(when: "more:true") {
${content}
}
}`)
  expect(hidden.querySelectorAll('[hidden] [data-smart-objects]')).toHaveLength(2)
})

it('同类短列表优先跟随详情，跨列等待会留下明显空白时允许错开，强制跨列仍等待两列', () => {
  const cards = [139,139,129,139,139,129,36,129,70,80].map((height,i) => ({
    height, wideHeight:height, minWidth:300, preferredWidth:360,
    follow:i === 6 || i === 8, span:i === 9 ? 2 as const : undefined,
  }))
  const plan = planLayout(cards,850,8)
  const positions = packSmartCards(cards.map((card,i) => ({...card, full:plan.full[i]!})),8,plan.mode)
  expect(positions[6]).toEqual({column:positions[5]!.column, top:positions[5]!.top+129+8})
  expect(positions[7]).toEqual({column:positions[4]!.column, top:positions[4]!.top+139+8})
  expect(positions[8]).toEqual({column:positions[6]!.column, top:positions[6]!.top+36+8})
  expect(positions[9]).toEqual({column:'1 / -1',top:Math.max(positions[7]!.top+129,positions[8]!.top+70)+8})
  expect(planLayout(cards,360,8).full.every(Boolean)).toBe(true)
})

it('文字测试台保留第 21 行长链接和第 77、80 行不同密度的完整列表', () => {
  const host = render(readFileSync(resolve(import.meta.dirname,'../../references/typography.dsl'),'utf8'))
  expect(host.querySelector('[data-smart-error],[data-smart-warning],[data-smart-expand]')).toBeNull()
  expect(host.querySelectorAll('.chat-smart-row')).toHaveLength(10)
  expect(host.querySelector('a[href^="https://www.gartner.com/"]')?.textContent).toBe('Gartner 2027 趋势')
  expect(host.querySelector('code')?.textContent).toBe('run --release')
  expect(host.querySelector('em')?.textContent).toBe('补充判断')
  expect(host.querySelector('del')?.textContent).toBe('旧结论')
  expect(host.querySelector('[data-smart-density="detail"]')?.textContent).toContain('行距更松')
  expect(host.querySelector('[data-smart-density="compact"]')?.textContent).toContain('更紧')
})

it('表格、时间线、说明和署名使用相同的安全行内格式，数字列不丢失', () => {
  const host = render(`@table("**表格**", columns: ["*名称*", "数量"]) {
  @row(values: ["==已交付== [明细](https://example.org/report)", 8])
}
@timeline("时间线") {
  @item("**复核**", when: "今日", detail: "[记录](https://example.org/log)")
}
@quote("原文", source: "*署名*")
@list("项目") {
  @item("详情", detail: "~~旧~~ [新](https://example.org/new)")
}`)
  expect(host.querySelectorAll('a')).toHaveLength(3)
  expect(host.querySelector('caption strong')?.textContent).toBe('表格')
  expect(host.querySelector('th em')?.textContent).toBe('名称')
  expect(host.querySelector('td mark')?.textContent).toBe('已交付')
  expect(host.querySelector('td[data-numeric]')?.textContent).toBe('8')
  expect(host.querySelector('cite em')?.textContent).toBe('署名')
  expect(host.querySelector('.chat-smart-timeline strong strong')?.textContent).toBe('复核')
  expect(host.querySelector('.chat-smart-list-detail del')?.textContent).toBe('旧')
})

it('操作行、按钮、标签和恢复内容不激活内链，普通列表拒绝非网页链接和凭据', () => {
  const link = '[说明](https://example.org/inside)'
  const host = render(`@list {
  @item("**标题** ${link}", detail: "${link}", url: "https://example.org/outer")
  @item("${link}", open: "project:1")
  @item("[跳转](javascript:alert(1)) [文件](file:///a) [对象](#local-file/x) [认证](https://user@example.org)")
}
@button("==操作== ${link}", open: "project:2")
@badge("**标签** ${link}")
@metric("*指标* ${link}", 10)
@unknown {
  @list {
    @item("${link}")
  }
  @table(columns: ["标题"]) {
    @row(values: ["${link}"])
  }
}`)
  expect(host.querySelectorAll('a')).toHaveLength(1)
  expect(host.querySelector('a')?.getAttribute('href')).toBe('https://example.org/outer')
  expect(host.querySelector('a a,button a,button button,a button,img,script')).toBeNull()
  expect(host.querySelector('button mark')?.textContent).toBe('操作')
  expect(host.querySelector('.smart-badge strong')?.textContent).toBe('标签')
  expect(host.querySelector('.chat-smart-metric em')?.textContent).toBe('指标')
  expect(host.querySelector('td')?.textContent).toBe(link)
})

it('长标题和说明直接显示全文，不增加字数警告或折叠操作', () => {
  const title = '展'.repeat(161)
  const detail = '长说明'.repeat(120) + '末尾'
  const host = render(`@list("说明") {
  @item("**${title}**", detail: "${detail}")
}`)
  expect(host.querySelector('.chat-smart-row strong strong')?.textContent).toBe(title)
  expect(host.querySelector('.chat-smart-list-detail')?.textContent).toBe(detail)
  expect(host.querySelector('[data-smart-warning],button')).toBeNull()
  const invalid = render(`@list("说明", density: dense) {
  @item("${title}")
}`)
  expect(invalid.querySelector('[data-smart-warning]')?.textContent).toContain('density')
})

it('已知行样式降级保留内容，错误行为字段仍然隔离，超限地址只保留文字', () => {
  const host = render(`@list {
  @item("保留甲", size: xl)
  @item("保留乙", size: md)
  @item("不可执行", badAction: true)
  @item("[超长地址](https://example.org/${'a'.repeat(4096)})")
}`)
  expect(host.querySelectorAll('.chat-smart-row')).toHaveLength(3)
  const diagnostic = host.querySelector('[data-smart-warning]')?.textContent
  expect(diagnostic).toContain('2, 3')
  expect(diagnostic).toContain('size')
  expect(host.textContent).not.toContain('不可执行')
  expect(host.querySelector('a')).toBeNull()
  expect(host.textContent).toContain('超长地址')
})

it('黑盒复测稿第 52–53 行完整显示，与单行结果一致，保留原文行号和安全链接边界', () => {
  const body = readFileSync(resolve(import.meta.dirname,'fixtures/smart-typography-multiline.dsl'),'utf8')
  const host = render(body)
  expect([...host.querySelectorAll('[data-smart-error]')].map(e => e.textContent)).toEqual([])
  expect(host.textContent).toContain('无换行超长中文段落')
  expect(host.textContent).toContain('以及中英混排时基线是否对齐得整齐。')
  expect(host.textContent).toContain('条件栈内的列表项')
  expect(host.textContent).toContain('密度值非法时的渲染结果')
  expect(host.querySelector('td strong')?.textContent).toBe('缩短两到三圈')
  expect(host.querySelector('.chat-smart-timeline mark')?.textContent).toBe('新的混动功率分配')
  expect(host.querySelectorAll('a[href="https://example.com/rich-text-action"]')).toHaveLength(2)
  expect(host.querySelector('a[href^="javascript:"],a[href*="reader@"]')).toBeNull()
  expect(host.querySelector('[data-smart-warning~="link"]')?.textContent).toContain(String(body.split('\n').findIndex(line => line.includes('不安全跳转地址'))+1))
  expect(host.querySelector('[data-smart-warning~="syntax"]')).toBeNull()
  expect(host.innerHTML).toBe(render(body.replace('"\n    )','")\n')).innerHTML)
})

it('跨行数组、嵌套调用、模板、转义和尾逗号沿用相同的字段校验', async () => {
  const body = String.raw`#let example(
    name,
) = {
  @text(name)
}
#example(
  "示例 \" ) [ { //",
)
@table(
  columns: [
    "一",
    // 行间说明
    "二",
  ],
) {
  @row(values: [
    "甲", "乙",
  ])
}
@input(label: "已完成", id: x, inputType: number, value: 1)
@input(label: "合计", id: y, inputType: number, value: 2)
@metric("比例", bind: ratio(
  x,
  y,
), unit: "%",)`
  const host = render(body)
  expect([...host.querySelectorAll('[data-smart-error]')].map(e => e.textContent)).toEqual([])
  expect(host.textContent).toContain('示例 " ) [ { //')
  const { updateSmartViewControl } = await import('@/components/common/chat/messages/smart/chatSmartLayout')
  const input = host.querySelector<HTMLInputElement>('input[data-smart-input="x"]')!
  updateSmartViewControl(input)
  expect(host.textContent).toContain('50%')
  input.value = '2'
  updateSmartViewControl(input)
  expect(host.textContent).toContain('100%')
  expect(host.querySelectorAll('td')).toHaveLength(2)
  expect(render(body.replace('"甲",','"甲",,')).querySelector('[data-smart-error]')).not.toBeNull()
})

it('流式未闭合调用不显示半截内容或修复提示，闭合后只出现一次', () => {
  const prefix = '```gugu-ui\n@text("已完成")\n@text(\n  "等待闭合"\n'
  const html = renderMdStream(prefix)
  expect(html).toContain('已完成')
  expect(html).not.toMatch(/等待闭合|data-smart-(warning|error)/)
  expect(renderMdStream(prefix + ')\n').match(/等待闭合/g)).toHaveLength(1)
})

it('只补全纯展示文字并合并孤立右括号提示，后续错误仍指向原始行', () => {
  const host = render('@text(\n"[文档](https://example.org)"\n@hint("后续")\n)\n)\n@project(0)')
  expect(host.querySelector('a')).toBeNull()
  expect(host.textContent).toContain('文档')
  expect(host.textContent).toContain('后续')
  expect(host.querySelectorAll('[data-smart-warning~="syntax"]')).toHaveLength(1)
  expect(host.textContent).toContain('1, 4, 5')
  expect(host.querySelector('[data-smart-error]')?.textContent).toContain('6')
})

it('残缺动作、条件、对象及断裂字符串不恢复，不吞掉下一条有效调用', () => {
  for (const head of ['@button("跳转",\n url: "https://example.org"', '@project(1', '@stack(when: "on:true" {\n@project(2)\n}', '@text("未闭合\n正文")', '@text("标题", when: "on:true"', '@projects([1,2)']) {
    const host = render(head+'\n@text("后续")')
    expect(host.textContent).toContain('后续')
    expect(host.querySelector('a,[data-smart-objects],[data-smart-action]')).toBeNull()
    expect(host.querySelector('[data-smart-error]')).not.toBeNull()
  }
})

it('时间线跨行动作禁用无效链接并保留标题，邻项仍能跳转', () => {
  const host = render(`@timeline {
  @item("受限 [内链](https://example.org/inside)",
    when: "周一",
    url: "javascript:alert(1)")
  @item("正常", when: "周二", url: "https://example.org/next")
}`)
  expect(host.querySelector('[data-smart-warning~="link"]')?.textContent).toContain('2')
  expect(host.querySelector('li')?.textContent).toContain('受限 内链')
  expect([...host.querySelectorAll('a')].map(a => a.href)).toEqual(['https://example.org/next'])
})

it('围栏闭合前已按完成态组合短指标、资源和双列卡片，跳过坏行不发生错位', () => {
  const source = `~~~gugu-ui
@panel {
  @metric("通过", 10)
  @metric("失败", 5)
  @file("/personal/a.pdf")
  @file("/personal/b.pdf")
  @grid(2) {
    @section("项目") {
      @project(1)
      @project(2)
    }
    @text("备注")
  }
}
`
  const layout = (html: string) => {
    const host = document.createElement('div')
    host.innerHTML = sanitizeChatHtml(html)
    return host.querySelector('.chat-smart-layout-view')!
  }
  const live = layout(renderMdStream(source))
  expect(live.querySelectorAll('.smart-metrics > .chat-smart-metric')).toHaveLength(2)
  expect(live.querySelectorAll('.smart-resources [data-smart-objects]')).toHaveLength(2)
  expect(live.querySelector('.chat-smart-section [data-columns="2"]')).toBeTruthy()
  expect(live.isEqualNode(layout(renderMd(source + '~~~')))).toBe(true)
  const broken = layout(renderMdStream(source.replace('@panel {', '@panel {\n  @project(-1)')))
  expect(broken.isEqualNode(live)).toBe(true)
})

it('计数指标到达后立即组合筛选区，保留滑条值与筛选结果', async () => {
  const { createApp, h, nextTick, ref } = await import('vue')
  const { default: Citations } = await import('@/components/common/chat/messages/GuguChatCitations.vue')
  const text = ref(`~~~gugu-ui
@panel {
  @slider("上限", id: limit, min: 0, max: 100, value: 90)
  @metric("当前", bind: limit)
  @list(id: rows, filter: lte(limit)) {
    @item("甲", value: 20)
    @item("乙", value: 80)
  }
`)
  const host = document.createElement('div')
  const app = createApp({ render: () => h(Citations, {
    html: renderMdStream(text.value), text: text.value, presenting: true,
  }) }).use(i18n)
  try {
    app.mount(host)
    await nextTick()
    const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!
    slider.value = '50'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    text.value += '  @metric("匹配", bind: count(rows))\n}\n'
    await nextTick()
    await nextTick()
    expect(host.querySelector('.smart-filter-group input')).toBe(slider)
    expect(slider.value).toBe('50')
    expect(host.querySelectorAll('[data-smart-list] li:not([hidden])')).toHaveLength(1)
    expect(host.querySelector('[data-smart-list] li[hidden]')?.textContent).toContain('乙')
  } finally { app.unmount() }
})
