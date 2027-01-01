import { expect, test } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

// 真实聊天窗口与合成业务数据。防止样式只在设计预览中生效。
for (const [width, columns] of [[390, 1], [800, 2], [1020, 2]] as const) {
  test(`工作台根据内容宽度降列，保留对象与交互 · ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/references/smart-compare.html#review')
    const view = page.locator('#review .chat-smart-layout-view')
    await expect(view.locator('.chat-smart-object,.artifact-file')).toHaveCount(26)
    const hero = view.locator('.smart-hero')
    const badges = hero.locator('.smart-badge')
    await expect(badges).toHaveCount(2)
    const [first, second] = await badges.evaluateAll(items => items.map(el => el.getBoundingClientRect().top))
    expect(first).toBe(second)
    const cover = (await hero.getByAltText('山海日落').boundingBox())!
    const frame = (await hero.boundingBox())!
    expect(cover.width).toBeCloseTo(frame.width - 2, 0)
    expect(cover.height).toBeCloseTo(Math.max(96,cover.width / 4), 0)
    expect(await hero.evaluate(el => getComputedStyle(el).borderStyle)).toBe('solid')
    await expect(view.locator('.chat-smart-section').first()).toHaveCSS('border-top-width','0px')
    const mix = view.locator('.chat-smart-section').filter({hasText:'跨类型业务组合'})
    const cards = mix.locator('.chat-smart-objects')
    await expect(cards).toHaveCount(9)
    await expect.poll(() => cards.evaluateAll(items => {
      const boxes = items.map(item => item.getBoundingClientRect())
      if (boxes.some((box,i) => boxes.slice(0,i).some(other =>
        box.top < other.bottom && other.top < box.bottom && box.left < other.right && other.left < box.right))) return 0
      return new Set(boxes.map(box => box.x)).size
    })).toBe(columns)
    expect(await view.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)

    const tabs = view.getByRole('group', { name: '视图' })
    const progress = view.locator('.chat-smart-progress-block')
    const chart = view.locator('.chat-smart-switch .chat-smart-chart')
    const progressBox = (await progress.boundingBox())!
    expect(progressBox.y + progressBox.height).toBeLessThan((await chart.boundingBox())!.y)
    const row = view.locator('.compact button').last()
    await row.hover()
    await expect.poll(() => row.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('1')
    expect(await row.evaluate(el => el.offsetWidth === el.parentElement!.clientWidth)).toBe(true)

    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
      const detail = tabs.getByRole('button', { name: '明细' })
      await detail.click()
      await expect(detail).toHaveAttribute('aria-pressed','true')
      await expect.poll(() => tabs.evaluate(el => {
        const pill = getComputedStyle(el, '::before')
        const x = new DOMMatrix(pill.transform).m41 + parseFloat(pill.left)
        return Math.abs(x - (el.lastElementChild as HTMLElement).offsetLeft)
      })).toBeLessThan(1)
      const legend = view.locator('legend')
      await expect(legend).toBeVisible()
      expect(await legend.evaluate(el => {
        const gap = el.nextElementSibling!.getBoundingClientRect().top - el.getBoundingClientRect().bottom
        return gap === parseFloat(getComputedStyle(el).getPropertyValue('--space-sm'))
      })).toBe(true)
      const checkbox = view.getByRole('checkbox', { name: '尺寸' })
      await checkbox.check()
      await expect(view.getByText('1项', { exact:true })).toBeVisible()
      await expect(checkbox).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)')
      await checkbox.uncheck()
      await tabs.getByRole('button', { name: '总览' }).click()
      await expect(progress).toBeVisible()
    }
    const more = view.getByRole('button', { name:'展开更多' })
    expect((await more.boundingBox())!.width).toBeCloseTo((await tabs.boundingBox())!.width, 0)
    await more.click()
    await expect(view.getByText('动画剪辑交付截止', { exact:true })).toBeVisible()
    // 滚动页面自身，避免自动滚动把被虚拟窗口裁切的内容带入视区。
    await page.locator('main').evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect(view.getByText('示例二 分镜脚本', { exact:true })).toBeInViewport()
  })
}

test('画布使用项目色，饼图筛选保留颜色，主题切换更新语义色', async ({ page }) => {
  await page.goto('/references/smart-compare.html#review')
  const pie = page.locator('#review [data-smart-chart="pie"]')
  const dots = pie.locator('[data-smart-pie-legend] li > span:first-child')
  await expect(dots).toHaveCount(4)
  const colors = () => dots.evaluateAll(items => items.map(el => getComputedStyle(el).backgroundColor))
  const initial = await colors()
  expect(new Set(initial).size).toBe(4)
  for (const label of ['每周进度','印刷数量','交付构成']) {
    const chart = page.locator('#review figure').filter({hasText:label})
    // 从画布读出已绘制的像素，避免只验证 DSL 属性、图例却漏掉图形本身。
    await expect.poll(() => chart.evaluate(root => {
      const canvas = root.querySelector('canvas')!
      const ctx = canvas.getContext('2d')!
      const pixels = ctx.getImageData(0,0,canvas.width,canvas.height).data
      const expected = new Set([...root.querySelectorAll('.chat-smart-swatch')]
        .map(el => getComputedStyle(el).color).filter(color => color.startsWith('rgb(')))
      if (expected.size < 2) return false
      for (let i=0; i<pixels.length && expected.size; i+=4) {
        if (pixels[i+3] === 255) expected.delete(`rgb(${pixels[i]}, ${pixels[i+1]}, ${pixels[i+2]})`)
      }
      return !expected.size
    })).toBe(true)
  }
  await page.getByRole('slider', { name:'最少件数' }).fill('3')
  await expect.poll(colors).toEqual(initial.slice(1))
  await page.locator('header').getByRole('button',{name:/深色|浅色/}).click()
  await expect.poll(async () => (await colors())[1]).not.toBe(initial[2])
  const updated = await colors()
  expect([updated[0],updated[2]]).toEqual([initial[1],initial[3]])
})

test('组件示例独立展示原文、交互和主题', async ({ page }) => {
  await page.goto('/references/smart-compare.html#cards')
  const samples = page.locator('#cards')
  await expect(samples.getByRole('article')).toHaveCount(1)
  await expect(samples.getByText(/组件或参数无效|无法显示/)).toHaveCount(0)
  await expect(samples.locator('[data-smart-error]')).toHaveCount(0)
  await expect(samples.getByRole('meter')).toHaveAttribute('aria-valuenow','75')
  await samples.getByAltText('海岸灯塔').scrollIntoViewIfNeeded()
  await expect.poll(() => samples.getByAltText('海岸灯塔').evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  const stats = samples.getByRole('article').last()
  await stats.getByText('查看交付明细').click()
  await expect(stats.locator('.smart-collapse summary svg')).toBeVisible()
  await expect(stats.getByRole('row')).toHaveCount(4)
  await expect(stats.getByText('装裱交接')).toBeVisible()
  await stats.getByRole('button', {name:'查看原文'}).click()
  await expect(samples.locator('pre')).toHaveCount(1)
  await expect(stats.locator('pre')).toContainText('compact: true')
  await page.locator('header').getByRole('button',{name:/深色|浅色/}).click()
  await page.setViewportSize({width:390,height:844})
  await expect(stats.getByRole('table')).toBeVisible()
  const ring = (await samples.getByRole('meter').boundingBox())!
  const frame = (await stats.locator('.msg-bubble').boundingBox())!
  expect(Math.abs(ring.x + ring.width / 2 - frame.x - frame.width / 2)).toBeLessThan(2)
  await stats.locator('.smart-collapse summary').press('Enter')
  await expect(stats.getByRole('table')).not.toBeVisible()
  await expect.poll(() => samples.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
})

test('内嵌插画随主题更新，可放大和查看 DSL，窄屏不溢出', async ({page}) => {
  await page.goto('/references/smart-compare.html#cards')
  const img = page.getByAltText('暮色群山与归帆')
  await img.scrollIntoViewIfNeeded()
  const source = async () => decodeURIComponent(await img.getAttribute('src') ?? '')
  await expect.poll(() => img.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  const initial = await source()
  expect(initial).toContain('url(#sky)')
  expect(initial).not.toContain('token:')
  await page.locator('header').getByRole('button',{name:/深色|浅色/}).click()
  await expect.poll(source).not.toBe(initial)
  await expect.poll(() => img.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await img.click()
  await expect(page.locator('dialog[open] img')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await page.setViewportSize({width:390,height:850})
  const card = page.getByRole('article').filter({has:img})
  await card.getByRole('button',{name:'查看原文'}).click()
  await expect(card.locator('pre')).toContainText('token:primary')
  expect(await card.evaluate(el=>el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
})

test('嵌套网格限制为两列并保留项目顺序、折叠流程图和联动筛选', async ({ page }) => {
  await page.setViewportSize({width:1192,height:954})
  await page.goto('/references/smart-compare.html#dashboard')
  const auto = page.locator('#dashboard')
  await expect(auto.locator('.chat-smart-object,.artifact-file')).toHaveCount(22)
  await expect(auto.locator('.smart-vector img')).toHaveCount(2)
  await expect(auto).not.toContainText(/参数无效|无法显示|格式有误/)
  await expect(auto.locator('.smart-vector img').last()).toBeHidden()
  await auto.getByText('查看流水线示意图').click()
  await expect(auto.locator('.smart-vector img').last()).toBeVisible()
  const positions = async () => auto.locator('.chat-smart-objects.is-detail').evaluateAll(cards =>
    cards.map(card => card.getBoundingClientRect().top))
  await expect.poll(async()=>new Set(await positions()).size).toBe(3)
  expect(await positions()).toHaveLength(3)
  await auto.getByRole('slider').fill('40')
  await expect(auto.locator('[data-smart-filter] li:visible')).toHaveCount(1)
  await expect(auto.getByText('1个',{exact:true})).toBeVisible()
  await expect(auto.getByRole('slider')).toHaveValue('40')
  await page.setViewportSize({width:390,height:844})
  await expect.poll(async()=>new Set(await positions()).size).toBe(3)
  await expect.poll(()=>auto.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
})

test('切换视角后十类对象重新按容器宽度补位，不塌缩成竖线', async ({ page }) => {
  await page.goto('/references/smart-compare.html#packing')
  const overview = page.locator('#packing')
  const row = overview.locator('[data-columns="2"]:has(> .chat-smart-objects)')
  await expect(row.locator('.chat-smart-object,.artifact-file')).toHaveCount(19)
  for (const width of [1192,390,800]) {
    await page.setViewportSize({width,height:900})
    await overview.getByRole('button',{name:'到期时间轴'}).click()
    await expect(overview.getByText('未来 120 天到期 · 最近 3 项')).toBeVisible()
    await overview.getByRole('button',{name:'对象总览'}).click()
    await expect(row).toBeVisible()
    const twoColumns = await row.evaluate(el => el.clientWidth >= 720)
    await expect.poll(() => row.evaluate(el => new Set(Array.from(el.children, c => c.getBoundingClientRect().x)).size))
      .toBe(twoColumns ? 2 : 1)
    const boxes = await row.locator(':scope > .chat-smart-objects').evaluateAll(nodes =>
      nodes.map(n => {
        const {width,top,height} = n.getBoundingClientRect()
        return {width,top,height}
      }))
    expect(boxes).toHaveLength(10)
    expect(boxes.every(b=>b.width >= 200 && b.height > 20)).toBe(true)
    expect(new Set(boxes.map(b=>b.top)).size).toBeGreaterThan(1)
    expect(boxes[0]!.top === boxes[1]!.top).toBe(twoColumns)
    expect(await row.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  }
})

test('对象等待期间预留卡片空间，完成后可打开，重新加载不堆叠文字', async ({ page }) => {
  await page.goto('/references/smart-compare.html#loading')
  const demo = page.locator('#loading')
  const preview = demo.locator('.sample [data-columns="2"]').first()
  for (const [width, theme] of [[390, 'dark'], [1060, 'light'], [1300, 'dark']] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    await expect(preview.locator('[aria-busy=true]').first()).toBeVisible()
    await expect(preview.locator('.skeleton-block').first()).toBeVisible()
    await expect(preview).not.toContainText('加载中')
    await expect(preview.getByRole('button')).toHaveCount(0)
    const columns = () => preview.locator('[data-smart-objects]').evaluateAll(nodes =>
      new Set(nodes.map(node=>node.getBoundingClientRect().left)).size)
    await expect.poll(columns).toBe(width === 390 ? 1 : 2)
    const height = (await preview.boundingBox())!.height
    await demo.getByRole('button', { name:'完成加载' }).click()
    await expect(preview.locator('[aria-busy=true], .skeleton-block')).toHaveCount(0)
    await expect(preview.locator('.chat-smart-object,.artifact-file')).toHaveCount(6)
    await expect.poll(columns).toBe(width === 390 ? 1 : 2)
    await expect.poll(async()=>Math.abs((await preview.boundingBox())!.height - height)).toBeLessThan(12)
    await preview.getByRole('button', { name:/海岸线摄影展/ }).first().click()
    await expect(page.getByRole('dialog')).toContainText('海岸线摄影展')
    await page.getByRole('button', { name:'关闭', exact:true }).click()
    await demo.getByRole('button', { name:'重新加载' }).click()
  }
})

test('双列自动补位时对象不重叠且保留输入', async ({page}) => {
  await page.setViewportSize({width:1100,height:960})
  await page.goto('/references/smart-compare.html#packing')
  const paired = page.locator('#packing')
  await paired.getByText('查看原文').click()
  await expect(paired.locator('pre')).toContainText('ratio(demoDone, demoAll)')
  await paired.getByText('收起原文').click()
  await expect(paired.locator('.chat-smart-object,.artifact-file')).toHaveCount(19)
  await expect(paired).not.toContainText(/参数无效|无法显示|格式有误/)
  const chart = (await paired.locator('figure').boundingBox())!
  const check = (await paired.locator('fieldset').boundingBox())!
  expect(chart.y).toBeGreaterThan(check.y + check.height)
  expect(chart.x).toBe(check.x)
  await paired.getByRole('checkbox').last().check()
  await expect(paired.getByText('3分',{exact:true})).toBeVisible()
  await paired.getByRole('spinbutton').first().fill('9')
  await expect(paired).toContainText('33.33%')
  await paired.getByText('到期时间轴').click()
  await expect(paired.getByText('动画剪辑 · 交付截止')).toBeVisible()
  await paired.getByText('对象总览').click()
  const first = paired.getByRole('spinbutton').first()
  await first.focus()
  for (const width of [1100,760,390,310,1100]) {
    await page.setViewportSize({width,height:960})
    await expect.poll(()=>paired.locator('[data-columns="2"]:has(> .chat-smart-objects)').evaluate(row=>{
      const outer = row.getBoundingClientRect()
      const boxes = Array.from(row.children,child=>child.getBoundingClientRect())
      return boxes.length===10 && boxes.every((b,i)=>b.width>200 && b.height>20 &&
        b.bottom<=outer.bottom+1 && b.right<=outer.right+1 &&
        boxes.slice(0,i).every(a=>a.bottom<=b.top || b.bottom<=a.top || a.right<=b.left || b.right<=a.left))
    })).toBe(true)
    await expect(first).toBeFocused()
    await expect(first).toHaveValue('9')
    await expect(paired.getByRole('checkbox').last()).toBeChecked()
    await expect.poll(()=>paired.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
    const [left,right] = await paired.getByRole('spinbutton').evaluateAll(inputs =>
      inputs.map(el=>el.getBoundingClientRect().top))
    if (width >= 760) expect(right).toBe(left)
    else expect(right).toBeGreaterThan(left)
  }
})

test('交付检查跨列图表、双列补位和窄窗切换保留控件状态', async ({ page }) => {
  await page.setViewportSize({width:1100,height:960})
  await page.goto('/references/smart-compare.html#delivery')
  const demo = page.locator('#delivery')
  await expect(demo.locator('.chat-smart-object,.artifact-file')).toHaveCount(15)
  const checklist = demo.getByRole('group').first()
  const check = (await checklist.boundingBox())!
  const chart = (await demo.locator('figure').boundingBox())!
  expect(chart.width).toBeGreaterThan(check.width*2)
  const fields = demo.getByRole('spinbutton')
  const inputs = await fields.evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect()))
  expect(inputs[0]!.x).toBeGreaterThan(check.x+check.width)
  expect(inputs[1]!.y).toBe(inputs[0]!.y)
  expect(inputs[1]!.x).toBeGreaterThan(inputs[0]!.x)
  expect(await checklist.evaluate(el=>el.querySelector('legend')!.getBoundingClientRect().top-el.getBoundingClientRect().top)).toBeGreaterThan(0)
  const tops = await demo.locator('.chat-smart-metric').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().top))
  expect(tops).toHaveLength(3)
  expect(chart.y).toBeGreaterThan(Math.max(...tops))
  await expect.poll(()=>demo.locator('.chat-smart-objects').evaluateAll(nodes=>{
    const boxes = nodes.map(n=>n.getBoundingClientRect())
    return boxes[5]!.top < Math.max(...boxes.slice(0,5).map(b=>b.bottom))
  })).toBe(true)
  await demo.getByRole('checkbox').last().check()
  await expect(demo.getByText('3分',{exact:true})).toBeVisible()
  await fields.first().fill('9')
  await expect(demo.getByText('33.33%',{exact:true})).toBeVisible()
  for (const width of [390,310,1100]) {
    await page.setViewportSize({width,height:960})
    await expect.poll(()=>demo.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(fields.first()).toBeFocused()
    await expect(fields.first()).toHaveValue('9')
    await expect(demo.getByRole('checkbox').last()).toBeChecked()
    await expect.poll(()=>demo.locator('.chat-smart-objects').evaluateAll(nodes=>{
      const boxes = nodes.map(n=>n.getBoundingClientRect())
      return boxes.every((b,i)=>boxes.slice(0,i).every(a=>a.bottom<=b.top || b.bottom<=a.top || a.right<=b.left || b.right<=a.left))
        ? new Set(boxes.map(b=>b.x)).size : 0
    })).toBe(width===1100?2:1)
  }
})

test('显式双列按网格自身宽度切换，窄窗恢复顺序', async ({page}) => {
  await page.setViewportSize({width:1200,height:900})
  await page.goto('/references/smart-compare.html#delivery')
  const grid = page.locator('#delivery [data-columns="2"]:has(> .chat-smart-objects)')
  await expect(grid.locator('.chat-smart-object,.artifact-file')).toHaveCount(15)
  for (const width of [719,720,719]) {
    await grid.evaluate((el, w) => { el.style.width = w + 'px' }, width)
    await expect.poll(() => grid.evaluate(el => {
      const cards = Array.from(el.children, child => child.getBoundingClientRect())
      const bottoms = [0,0]
      const gap = parseFloat(getComputedStyle(el).rowGap)
      return cards.every(card => {
        const lane = el.clientWidth < 720 || bottoms[0]! <= bottoms[1]! ? 0 : 1
        const top = bottoms[lane] || cards[0]!.top
        bottoms[lane] = card.bottom + gap
        return Math.abs(card.top - top) < 1 && (card.left === cards[0]!.left) === (lane === 0)
      })
    })).toBe(true)
  }
})

test('缺失内容在表格前提示，键盘展开时位置稳定', async ({page}) => {
  await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith('/auth/me')
      ? {id:1, username:'demo', timezone:'UTC'} : {},
  }))
  await page.goto('/design')
  const guide = page.locator('#gugu-ui')
  await guide.getByText('局部警告', {exact:true}).click()
  const preview = guide.locator('.preview')
  const warning = preview.locator('details[data-smart-warning] > summary')
  await warning.scrollIntoViewIfNeeded()
  const button = (await warning.boundingBox())!
  const title = (await preview.locator('caption').boundingBox())!
  await expect(warning).toContainText('部分内容无法展示')
  expect(button.y + button.height).toBeLessThanOrEqual(title.y + 1)
  await warning.focus()
  await page.keyboard.press('Enter')
  await expect(preview.locator('details[open] > div')).toContainText('第 3 行')
  await expect(preview.locator('tbody tr')).toHaveCount(2)
  expect((await warning.boundingBox())!.y).toBeCloseTo(button.y, 0)
})

test('整份简报共用一份原文，切换主题和窄窗保留内容', async ({ page }) => {
  await page.goto('/references/smart-compare.html#typography')
  const section = page.locator('#typography')
  await expect(section.getByRole('article')).toHaveCount(1)
  // 目录只定位，滚动时各场景始终在同一条文档流中。
  const chapters = page.locator('main > section')
  await expect(chapters).toHaveCount(await page.getByRole('navigation').getByRole('link').count())
  expect(await chapters.evaluateAll(nodes => nodes.every((node,i) => {
    const box = node.getBoundingClientRect()
    return box.height > 0 && (!i || box.top >= nodes[i-1]!.getBoundingClientRect().bottom)
  }))).toBe(true)
  await expect(section.locator('code')).toHaveText('Print_V3')
  await expect(section.locator('del')).toHaveText('Print_V2')
  await expect(section.locator('blockquote cite')).toContainText('策展人')
  await expect(section.locator('mark')).toHaveCount(2)
  await section.getByRole('button',{name:'查看原文'}).click()
  for (const name of ['@title','@quote','@highlight','@hint']) await expect(section.locator('pre')).toContainText(name)
  await page.setViewportSize({ width:390, height:844 })
  for (const theme of ['dark','light']) {
    if (await page.locator('html').getAttribute('data-theme') !== theme)
      await page.getByRole('button', { name: theme === 'dark' ? '深色' : '浅色', exact:true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
    await expect(section.locator('pre')).toBeVisible()
    expect(await section.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await section.locator('.smart-collapse summary').click()
  await expect(section.getByText('周五 16:00 前确认最终文件。',{exact:true})).toBeVisible()
  await expect(section.locator('[data-smart-error]')).toHaveCount(0)
  await section.getByRole('link',{name:'查看交付检查'}).click()
  await expect(page.locator('#delivery h2')).toBeInViewport()
})

test('交付分析使用正式图表，支持悬停、缺值、多系列、筛选和窄窗', async ({page}) => {
  await page.goto('/references/smart-compare.html#charts')
  const section = page.locator('#charts')
  await expect(section.locator('canvas')).toHaveCount(8)
  await expect(section.locator('[data-smart-error],[data-smart-warning]')).toHaveCount(0)
  const chart = (name:string) => section.locator('figure').filter({hasText:name})
  const line = chart('累计交付')
  const canvas = line.locator('canvas')
  await expect(line.locator('[data-smart-last]')).toHaveText('18件')
  const height = (await canvas.boundingBox())!.height
  expect(height).toBeLessThan((await chart('分组累计').locator('canvas').boundingBox())!.height)
  expect(height).toBeGreaterThanOrEqual(64)
  expect(height).toBeLessThanOrEqual(88)
  const snapshot = () => canvas.evaluate(el => (el as HTMLCanvasElement).toDataURL())
  const before = await snapshot()
  await canvas.hover()
  await expect.poll(snapshot).not.toBe(before)
  await section.getByText('查看两组复核记录').click()
  await expect(chart('抽样复核率').locator('[data-smart-last]')).toHaveText(['100%','90%'])
  await expect(chart('复核用时').locator('[data-smart-last]')).toHaveText(['12分钟','16分钟'])
  const filter = chart('达标日期')
  const slider = section.getByRole('slider')
  await slider.press('ArrowRight')
  await expect(filter.locator('[data-smart-last]')).toHaveText('4件')
  await slider.press('End')
  await expect(filter.locator('canvas')).toBeHidden()
  await expect(filter.locator('[data-smart-empty]')).toBeVisible()
  await slider.press('Home')
  await expect(filter.locator('[data-smart-last]')).toHaveText('3件')
  await section.getByRole('button',{name:'查看原文'}).click()
  await expect(section.locator('pre')).toContainText('kind: line, compact: true')
  await page.getByRole('button',{name:'窄窗',exact:true}).click()
  await page.getByRole('link',{name:'文字排版'}).click()
  await page.getByRole('link',{name:'图表',exact:true}).click()
  await expect(section.locator('pre')).toBeVisible()
  await expect(slider).toHaveValue('1')
  await expect.poll(()=>section.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  const frame = (await section.boundingBox())!
  expect(frame.width).toBeLessThanOrEqual(360)
  expect(Math.abs(frame.x + frame.width/2 - page.viewportSize()!.width/2)).toBeLessThan(10)
})

test('看板时间线跨列后随宽度换向，筛选和换算保留当前输入', async ({page}) => {
  await page.setViewportSize({ width: 1200, height: 960 })
  await page.goto('/references/smart-compare.html#dashboard')
  const board = page.locator('#dashboard')
  const entries = board.locator('.chat-smart-timeline li')
  const fields = board.getByRole('spinbutton')
  await expect(entries).toHaveCount(4)
  // 模拟图表明细展开后右列反超左列，完成率应自动换列，时间线仍从两列之后开始。
  const chart = board.locator('figure').first()
  const ring = board.locator('.smart-ring')
  const onLeft = async () => (await ring.boundingBox())!.x < (await chart.boundingBox())!.x
  await expect.poll(onLeft).toBe(false)
  await chart.evaluate(el => { el.style.minHeight = '780px' })
  await expect.poll(onLeft).toBe(true)
  await expect.poll(async () => {
    const box = (await chart.boundingBox())!
    return (await entries.first().boundingBox())!.y >= box.y + box.height
  }).toBe(true)
  await chart.evaluate(el => { el.style.minHeight = '' })
  await expect.poll(onLeft).toBe(false)
  await board.getByRole('slider').fill('40')
  await board.locator('.chat-smart-switch button').last().click()
  await fields.last().fill('16')
  for (const width of [1200, 360, 1200]) {
    await page.setViewportSize({ width, height:960 })
    await expect.poll(() => entries.evaluateAll(items => new Set(items.map(el=>el.getBoundingClientRect().top)).size))
      .toBe(width === 360 ? 4 : 1)
    await expect.poll(() => fields.evaluateAll(items => new Set(items.map(el=>el.getBoundingClientRect().top)).size))
      .toBe(width === 360 ? 2 : 1)
    await expect(fields.last()).toBeFocused()
    await expect(board.locator('[data-smart-filter] li:visible')).toHaveCount(1)
    await expect(board.locator('.chat-smart-switch [data-smart-panel]:visible')).toContainText('已完成项目')
    await expect(board).toContainText('50%')
    await expect.poll(()=>board.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  }
})

test('布局恢复提示靠右，指标在宽屏同行、窄屏换行', async ({page}) => {
  await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith('/auth/me')
      ? {id:1, username:'demo', timezone:'UTC'} : {},
  }))
  await page.goto('/design')
  const guide = page.locator('#gugu-ui')
  await guide.getByText('布局恢复', {exact:true}).click()
  const preview = guide.locator('.preview')
  const metrics = preview.locator('.chat-smart-metric')
  await expect(metrics).toHaveCount(3)
  await expect(preview.locator('li')).toHaveCount(2)
  const warning = preview.locator('details[data-smart-warning] > summary')
  await expect(warning).toHaveAccessibleName(/部分布局已自动调整/)
  expect((await warning.boundingBox())!.x).toBeGreaterThan((await metrics.last().boundingBox())!.x)
  const rows = () => metrics.evaluateAll(nodes => new Set(nodes.map(node => node.getBoundingClientRect().top)).size)
  await expect.poll(rows).toBe(1)
  await page.setViewportSize({width:390,height:850})
  await expect.poll(rows).toBeGreaterThan(1)
  expect(await preview.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
})

test('详情分区恢复内层双列，跨类型组合和文件区利用剩余空间，窄窗顺序不变', async ({page}) => {
  await page.setViewportSize({width:1132,height:954})
  await page.goto('/references/smart-compare.html#review')
  const review = page.locator('#review')
  const details = review.locator('.chat-smart-section').filter({hasText:'重点对象 · 详情卡'})
  const compact = review.locator('.chat-smart-section').filter({hasText:'次要对象 · 紧凑列表'})
  const mix = review.locator('.chat-smart-section').filter({hasText:'跨类型业务组合'})
  const projects = review.locator('.chat-smart-section').filter({hasText:'多项目进度概览'})
  const files = page.locator('#dashboard .artifact-file')
  const columns = (area: typeof review) => area.evaluateAll(cells =>
    new Set(cells.map(cell => Math.round(cell.getBoundingClientRect().x))).size)
  const readOrder = () => review.locator('.chat-smart-objects').evaluateAll(items=>items.map(item=>item.getAttribute('data-smart-objects')))
  await expect(review.locator('.chat-smart-object,.artifact-file')).toHaveCount(26)
  const initial = await readOrder()
  for (const width of [1132,915,360,915,1132]) {
    await page.setViewportSize({width,height:954})
    const wide = width > 720
    await expect.poll(()=>columns(details.locator('.chat-smart-object'))).toBe(wide ? 2 : 1)
    await expect.poll(()=>columns(projects.locator('.chat-smart-object'))).toBe(wide ? 2 : 1)
    await expect.poll(()=>files.evaluateAll(items=>new Set(items.map(el=>el.getBoundingClientRect().top)).size))
      .toBe(wide ? 2 : 5)
    // 缩放会触发分帧排版与滚动锚定，在同一帧测量两个分区的实际间距。
    await expect.poll(() => details.or(compact).evaluateAll(items => {
      const [first,second] = items.map(item => item.getBoundingClientRect())
      return items.length === 2 && second.top >= first.bottom - 1
    })).toBe(true)
    expect(await readOrder()).toEqual(initial)
    if (wide) {
      // 详情卡可先补短列，同时紧凑联系人应跟随对应联系人。两列不因技能组强行对齐。
      await expect.poll(() => mix.locator('.chat-smart-objects').evaluateAll(items => {
        const [report,client,contact,skill,list] = items.slice(-5).map(item => item.getBoundingClientRect())
        return report.x === skill.x && client.x === contact.x && contact.x === list.x &&
          skill.y >= report.bottom && skill.y - report.bottom <= 10 &&
          list.y >= contact.bottom && list.y - contact.bottom <= 10
      })).toBe(true)
      const resources = await files.evaluateAll(items=>items.map(el=>el.getBoundingClientRect().top))
      expect(new Set(resources.slice(0,3)).size).toBe(1)
      expect(resources[3]).toBe(resources[4])
    }
  }
})

test('文字测试台的长链接、三档行距和对齐在明暗主题与窄窗均可读', async ({page}) => {
  await page.goto('/references/smart-compare.html#text-lab')
  const lab = page.locator('#text-lab')
  await expect(lab.locator('.chat-smart-row')).toHaveCount(10)
  for (const width of [1132,360]) {
    await page.setViewportSize({width,height:954})
    await page.getByRole('button',{name:/^(深色|浅色)$/}).click()
    await expect(lab.locator('[data-smart-warning],[data-smart-error]')).toHaveCount(0)
    await expect(lab.getByRole('link',{name:'Gartner 2027 趋势'})).toHaveAttribute('href',/^https:\/\/www\.gartner\.com\//)
    const [normal,detail,compact] = await lab.locator('.chat-smart-row').evaluateAll(rows =>
      rows.slice(-3).map(row=>parseFloat(getComputedStyle(row).paddingBlockStart)))
    expect(detail).toBeGreaterThan(normal)
    expect(normal).toBeGreaterThan(compact)
    expect(await lab.locator('[data-ui-align]').evaluateAll(items=>items.map(item=>getComputedStyle(item).justifyContent))).toEqual(['start','center','end'])
    const sizes = await lab.locator('[data-ui-size]').evaluateAll(nodes=>nodes.map(el=>parseFloat(getComputedStyle(el).fontSize)))
    expect(sizes).toHaveLength(5)
    expect(sizes.every((size,i)=>!i || size < sizes[i-1]!)).toBe(true)
    const [medium,bold,normalWeight] = await lab.locator('[data-ui-weight]').evaluateAll(nodes=>nodes.map(el=>Number(getComputedStyle(el).fontWeight)))
    expect(normalWeight).toBeLessThan(medium)
    expect(medium).toBeLessThan(bold)
    const strong = lab.locator('.chat-smart-row strong strong').first()
    expect(await strong.evaluate(el=>Number(getComputedStyle(el).fontWeight) > Number(getComputedStyle(el.parentElement!).fontWeight))).toBe(true)
    expect(await lab.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  }
})
