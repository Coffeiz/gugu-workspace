import { test, expect } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: 'no-preference' })

for (const [host, selector] of [['gugu', '.chat-messages'], ['external', '.ea-messages']] as const) {
  for (const reading of [false, true]) {
    test(`${host} 收纳时保持${reading ? '正在阅读的中间消息' : '底部最终答复'}稳定`, async ({ page }) => {
      await page.goto('/e2e/fixtures/turn-collapse.html?' + host)
      const viewport = page.locator(selector)
      await expect(viewport.getByText('已完成核对。')).toBeVisible()
      const result = await viewport.evaluate(async (el, reading) => {
        const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))
        el.scrollTop = el.scrollHeight
        await frame()
        await frame()
        if (reading) el.scrollTop -= 180
        await frame()
        await frame()
        const rows = [...el.querySelectorAll<HTMLElement>('[data-turn-index]')]
        const anchor = reading ? rows.find(row => row.getBoundingClientRect().bottom > el.getBoundingClientRect().top + 30)! : rows.at(-1)!
        const index = anchor.dataset.turnIndex
        const before = anchor.getBoundingClientRect().top
        const offsets: number[] = []
        const heights = new Set<number>()
        let titleAnimated = false
        const start = performance.now()
        document.querySelector<HTMLButtonElement>('#finish')!.click()
        do {
          await frame()
          const target = el.querySelector(`[data-turn-index="${index}"], [data-turn-source="${index}"]`)
          if (!target) throw new Error('收纳时丢失可见消息')
          offsets.push(Math.round(target.getBoundingClientRect().top - before))
          const title = el.querySelector('.turn-work-summary .activity-label')
          if (title?.getAnimations({ subtree: true }).length) titleAnimated = true
          heights.add(el.querySelector('.turn-work-reveal')?.clientHeight ?? 0)
        } while (performance.now() - start < 650)
        return { offsets, titleAnimated, heights: [...heights], gap: el.scrollHeight - el.clientHeight - el.scrollTop }
      }, reading)
      const summary = viewport.locator('.turn-work-summary button').first()
      await expect(summary).toHaveAttribute('aria-expanded', String(reading))
      expect(result.titleAnimated).toBe(!reading)
      if (reading) {
        expect(Math.max(...result.offsets.map(Math.abs))).toBeLessThanOrEqual(2)
      } else {
        expect(result.gap).toBeLessThanOrEqual(1)
        // 运行状态栏移除后答复可顺势下移，但不能先跳到上方再回弹。
        expect(Math.min(...result.offsets)).toBeGreaterThanOrEqual(-2)
        expect(Math.abs(result.offsets[0]!)).toBeLessThanOrEqual(2)
        expect(result.heights.length).toBeGreaterThan(2)
        await summary.click()
        await expect(viewport.getByText('阶段进展 1', { exact: true })).toBeVisible()
      }
    })
  }

  test(`${host} 减少动态效果时直接展示摘要，仍能手动回看`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/e2e/fixtures/turn-collapse.html?' + host)
    const viewport = page.locator(selector)
    await expect(viewport.getByText('已完成核对。')).toBeVisible()
    await viewport.evaluate(el => { el.scrollTop = el.scrollHeight })
    await page.getByRole('button', { name: '结束本轮' }).click()
    const summary = viewport.locator('.turn-work-summary')
    await expect(summary).toBeVisible()
    expect(await summary.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
    await summary.getByRole('button', { expanded: false }).click()
    await expect(viewport.getByText('阶段进展 1', { exact: true })).toBeVisible()
  })
}

test('放大设计样板时，整轮自动收纳和手动收起都不会让提问气泡瞬移', async ({ page }) => {
  await page.goto('/e2e/fixtures/turn-collapse.html?preview')
  await page.locator('.chat-header .btn-group .popup-icon-btn').first().click()
  await page.getByRole('button', { name: '播放样板' }).click()
  const chat = page.locator('.chat-messages')
  await expect(chat.getByText(/日历暂时没能读取/)).toBeVisible({ timeout: 15000 })
  const positions = await chat.evaluate(async el => {
    const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))
    const top = () => el.querySelector('.msg.user')!.getBoundingClientRect().top - el.getBoundingClientRect().top
    const summary = () => el.querySelector<HTMLButtonElement>('.turn-work-summary button')
    const left = (selector: string) => el.querySelector(selector)!.getBoundingClientRect().left
    const bubble = '.msg.ai .msg-bubble'
    const tool = '.msg.tool .activity-label'
    let before = top()
    let bubbleLeft = left(bubble)
    let toolLeft = left(tool)
    while (!summary()) {
      before = top()
      bubbleLeft = left(bubble)
      toolLeft = left(tool)
      await frame()
    }
    const first = top()
    const shifts = []
    while (el.querySelector('.turn-work-reveal')) {
      shifts.push(Math.abs(left(bubble) - bubbleLeft), Math.abs(left(tool) - toolLeft))
      await frame()
    }
    summary()!.click()
    await new Promise(resolve => setTimeout(resolve, 450))
    el.scrollTop = el.scrollHeight
    await frame()
    await frame()
    const gaps = []
    for (const distance of [50, 15, 0]) {
      if (!el.querySelector('.turn-work-reveal')) {
        summary()!.click()
        await new Promise(resolve => setTimeout(resolve, 450))
      }
      el.scrollTop = el.scrollHeight - el.clientHeight - distance
      await frame()
      await frame()
      const origin = el.scrollTop
      const start = top()
      let advance = 0
      summary()!.click()
      await frame()
      const early = top()
      while (el.querySelector('.turn-work-reveal')) {
        advance = Math.max(advance, el.scrollTop - origin)
        await frame()
      }
      gaps.push({ origin, advance, start, early, end: top() })
    }
    return { before, first, gaps, shifts }
  })
  expect(positions.shifts.length).toBeGreaterThan(0)
  expect(Math.max(...positions.shifts)).toBeLessThanOrEqual(1)
  expect(Math.abs(positions.first - positions.before)).toBeLessThanOrEqual(2)
  for (const { origin, advance, start, early, end } of positions.gaps) {
    expect(origin).toBeGreaterThan(0)
    expect(advance).toBeLessThanOrEqual(1)
    expect(end).toBeGreaterThan(start)
    expect(Math.abs(early - start)).toBeLessThanOrEqual(2)
  }
})
