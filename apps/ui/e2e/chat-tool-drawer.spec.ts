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
