import { expect, test } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

// 真实聊天窗口与合成业务数据。防止样式只在设计预览中生效。
for (const [width, columns] of [[390, 1], [800, 2], [1020, 3]] as const) {
  test(`工作台根据内容宽度降列，保留对象与交互 · ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/references/smart-compare.html')
    const view = page.locator('#review .chat-smart-layout-view')
    await expect(view.locator('.chat-smart-object,.artifact-file')).toHaveCount(26)
    const stacks = view.locator('[data-columns="3"] > .chat-smart-layout')
    await expect(stacks).toHaveCount(3)
    const tops = await stacks.evaluateAll(items => items.map(item => item.getBoundingClientRect().top))
    expect(tops.filter(y => y === tops[0])).toHaveLength(columns)
    expect(await view.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)

    const tabs = view.getByRole('group', { name: '视图' })
    const progress = view.locator('.chat-smart-progress-block')
    const chart = view.locator('.chat-smart-switch .chat-smart-chart')
    const progressBox = (await progress.boundingBox())!
    expect(progressBox.y + progressBox.height).toBeLessThan((await chart.boundingBox())!.y)
    const row = view.locator('.chat-smart-split .compact button').last()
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
    await page.locator('main.compare').evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect(view.getByText('示例二 分镜脚本', { exact:true })).toBeInViewport()
  })
}

test('画布使用项目色，饼图筛选保留颜色，主题切换更新语义色', async ({ page }) => {
  await page.goto('/references/smart-compare.html')
  const pie = page.locator('[data-smart-chart="pie"]')
  const dots = pie.locator('[data-smart-pie-legend] li > span:first-child')
  await expect(dots).toHaveCount(4)
  const colors = () => dots.evaluateAll(items => items.map(el => getComputedStyle(el).backgroundColor))
  const initial = await colors()
  expect(new Set(initial).size).toBe(4)
  for (const label of ['每周进度','印刷数量','交付构成']) {
    const chart = page.locator('figure').filter({hasText:label})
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

test('增强和基础 DSL 独立展示原文、交互和主题', async ({ page }) => {
  await page.goto('/references/smart-compare.html')
  const samples = page.locator('.samples')
  await expect(samples.getByRole('article')).toHaveCount(8)
  await expect(samples.getByText(/组件或参数无效|无法显示/)).toHaveCount(0)
  await expect(samples.locator('[data-smart-error]')).toHaveCount(0)
  await expect(samples.getByRole('meter')).toHaveAttribute('aria-valuenow','75')
  await expect.poll(() => samples.getByAltText('海岸灯塔').evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  const stats = samples.getByRole('article').last()
  await stats.getByText('查看交付明细').click()
  await expect(stats.locator('summary svg')).toBeVisible()
  await expect(stats.getByRole('row')).toHaveCount(4)
  await samples.getByRole('button', { name:'查看交付明细' }).first().click()
  await expect(samples.getByText('装裱交接')).toHaveCount(2)
  await stats.getByRole('button', {name:'查看原文'}).click()
  await expect(samples.locator('pre')).toHaveCount(1)
  await expect(stats.locator('pre')).toContainText('sparkline')
  await page.locator('header').getByRole('button',{name:/深色|浅色/}).click()
  await page.setViewportSize({width:390,height:844})
  await expect(stats.getByRole('table')).toBeVisible()
  const ring = (await samples.getByRole('meter').boundingBox())!
  const frame = (await stats.boundingBox())!
  expect(Math.abs(ring.x + ring.width / 2 - frame.x - frame.width / 2)).toBeLessThan(2)
  await stats.locator('summary').press('Enter')
  await expect(stats.getByRole('table')).not.toBeVisible()
  await expect.poll(() => samples.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
})

test('内嵌插画随主题更新，可放大和查看 DSL，窄屏不溢出', async ({page}) => {
  await page.goto('/references/smart-compare.html')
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
