import { expect, test } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'no-preference' })

test('外部会话贴底收起已完成工具时，抽屉下沿到视口底部的间距保持不变', async ({ page }) => {
  await page.goto('/e2e/fixtures/chat-tool-drawer.html')
  const summary = page.getByRole('button', { expanded: true })
  await expect(summary).toBeVisible()
  const gaps = await summary.evaluate(async button => {
    const viewport = button.closest('.scroll-surface')!
    const drawer = button.closest('.tool-activity')!
    const gap = () => viewport.getBoundingClientRect().bottom - drawer.getBoundingClientRect().bottom
    const samples = [gap()]
    const start = performance.now()
    button.click()
    do {
      await new Promise(requestAnimationFrame)
      samples.push(gap())
      if (performance.now() - start > 2000) throw new Error('工具行未完成收起')
    } while (drawer.querySelector('.tool-event-head'))
    return samples
  })
  expect(gaps.length).toBeGreaterThan(2)
  expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1)
})

test('已查看图片收起时，末帧和卸载后回复的间距一致', async ({ page }) => {
  await page.goto('/e2e/fixtures/chat-tool-drawer.html?viewed')
  const summary = page.getByRole('button', { expanded: true })
  await expect(summary).toBeVisible()
  const gaps = await summary.evaluate(async button => {
    const row = button.closest('.turn-artifacts-viewed')!
    const reply = document.querySelector('.fixture-reply')!
    const gap = () => reply.getBoundingClientRect().top - button.getBoundingClientRect().bottom
    button.click()
    const deadline = performance.now() + 2000
    const frame = () => new Promise(requestAnimationFrame)
    let animation: Animation | undefined
    while (!animation) {
      await frame()
      animation = row.querySelector('.viewed-reveal')?.getAnimations()
        .find(item => item instanceof CSSTransition && item.transitionProperty === 'height')
      if (performance.now() > deadline) throw new Error('未启动高度过渡')
    }
    animation.pause()
    const duration = animation.effect!.getComputedTiming().activeDuration
    animation.currentTime = Number(duration) - 1
    const before = gap()
    animation.finish()
    while (row.querySelector('.viewed-reveal')) {
      if (performance.now() > deadline) throw new Error('图片区未完成收起')
      await frame()
    }
    return [before, gap()] as const
  })
  expect(Math.abs(gaps[0] - gaps[1])).toBeLessThanOrEqual(1)
})

test('回合工具抽屉和已查看图片标题使用相同的图标与文字起点', async ({ page }) => {
  await page.goto('/e2e/fixtures/chat-tool-drawer.html?viewed')
  const work = page.getByRole('button', { expanded: false })
  const viewed = page.getByRole('button', { expanded: true })
  await expect(work).toBeVisible()
  await expect(viewed).toBeVisible()
  for (const part of ['.activity-symbol', '.activity-text']) {
    const workBox = await work.locator(part).boundingBox()
    const viewedBox = await viewed.locator(part).boundingBox()
    expect(Math.abs(workBox!.x - viewedBox!.x)).toBeLessThanOrEqual(1)
  }
  const workBox = await work.boundingBox()
  const viewedBox = await viewed.boundingBox()
  expect(viewedBox!.height).toBe(workBox!.height)
})
