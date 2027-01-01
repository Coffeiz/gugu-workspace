import { expect, test } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

type Position = { messageKey: string; offset: number }

type Viewport = { key?: string; offset?: number; top: number; gap: number }

declare global {
  interface Window {
    switchPage(atBottom: boolean): Promise<{ before: Viewport; samples: Viewport[] }>
    returnToMiddle(continueReading?: boolean): Promise<{
      anchor: Position; samples: (Position | null)[]; cachedFrames: number; beforeMerge: Position; final: Position
    }>
    reflowHistory(): Promise<{ growth: number; overlap: number; gap: number; tail: number[] }>
    resumeFollowing(): Promise<number[]>
    streamHistory(id: number): Promise<{ gaps: number[]; errors: number[] }>
    openHistory(mode: string): Promise<number[]>
    readEarlier(): Promise<{ growth: number; anchor: unknown; restored: unknown; before: number; after: number }>
  }
}

test('冷加载、缓存切回和外部会话逐帧贴底，恢复阅读后末行增高不抢滚动', async ({ page }) => {
  await page.goto('/e2e/fixtures/chat-session-scroll.html')
  await page.waitForFunction(() => typeof window.openHistory === 'function')
  for (const mode of ['cold', 'cached', 'external']) {
    const gaps = await page.evaluate(value => window.openHistory(value), mode)
    expect(gaps.length, mode).toBeGreaterThanOrEqual(8)
    expect(Math.max(...gaps.map(Math.abs)), mode).toBeLessThanOrEqual(2)
    const reading = await page.evaluate(() => window.readEarlier())
    expect(reading.growth, mode).toBeGreaterThan(100)
    expect(reading.anchor).toBeTruthy()
    expect(reading.restored).toEqual(reading.anchor)
    expect(Math.abs(reading.before - reading.after)).toBeLessThanOrEqual(1)
  }
})

test('离开长会话中段再切回，缓存首帧和校验后的正文都停在原消息', async ({ page }) => {
  await page.goto('/e2e/fixtures/chat-session-scroll.html?native')
  const { anchor, samples, cachedFrames } = await page.evaluate(() => window.returnToMiddle())
  expect(anchor).toBeTruthy()
  expect(cachedFrames).toBeGreaterThan(0)
  for (const position of samples) {
    expect(position?.messageKey).toBe(anchor.messageKey)
    expect(Math.abs(position!.offset - anchor.offset)).toBeLessThanOrEqual(2)
  }
})

test('缓存恢复中段后继续往下读，迟到的历史不拉回旧位置', async ({ page }) => {
  await page.goto('/e2e/fixtures/chat-session-scroll.html?native')
  const { anchor, beforeMerge, final } = await page.evaluate(() => window.returnToMiddle(true))
  expect(beforeMerge).toBeTruthy()
  expect(beforeMerge).not.toEqual(anchor)
  expect(final).toEqual(beforeMerge)
})

for (const [id, label, query] of [
  [11, '咕咕长消息', '?native'],
  [13, '咕咕高矮混排并前插历史', '?native'],
  [13, '外部 Agent 长消息并前插历史', ''],
] as const) {
  test(`生成中贴底，连续上下滚动${label}不跳行，停下后不抢位置`, async ({ page }) => {
    await page.goto('/e2e/fixtures/chat-session-scroll.html' + query)
    const { gaps, errors } = await page.evaluate(value => window.streamHistory(value), id)
    expect(Math.max(...gaps.map(Math.abs))).toBeLessThanOrEqual(2)
    expect(errors).toHaveLength(164)
    expect(errors).not.toContain(-1)
    expect(Math.max(...errors)).toBeLessThanOrEqual(2)
    const resumed = await page.evaluate(() => window.resumeFollowing())
    expect(Math.max(...resumed.map(Math.abs))).toBeLessThanOrEqual(2)
  })
}

for (const query of ['?native', '?external']) {
  test(`运行中历史表格反复变高变矮，工具和后续气泡逐帧不重叠 ${query}`, async ({ page }) => {
    await page.goto('/e2e/fixtures/chat-session-scroll.html' + query)
    const result = await page.evaluate(() => window.reflowHistory())
    expect(result.growth).toBeGreaterThan(200)
    expect(result.overlap).toBeLessThanOrEqual(1)
    expect(result.gap).toBeLessThanOrEqual(2)
    expect(Math.max(...result.tail)).toBeLessThanOrEqual(1)
    expect(Math.max(...result.tail) - Math.min(...result.tail)).toBeLessThanOrEqual(2)
  })
}

for (const [name, query] of [['咕咕', '?native'], ['外部智能体', '']] as const) {
  test(`切换页面后${name}的缓存列表首帧可读，保持阅读位置和贴底意图`, async ({ page }) => {
    await page.goto('/e2e/fixtures/chat-session-scroll.html' + query)
    for (const atBottom of [false, true]) {
      const { before, samples } = await page.evaluate(value => window.switchPage(value), atBottom)
      expect(before.key).toBeTruthy()
      expect(before.top).toBeGreaterThan(500)
      if (atBottom) expect(before.gap).toBeLessThanOrEqual(1)
      else expect(before.gap).toBeGreaterThan(500)
      for (const sample of samples) {
        expect(sample.key).toBe(before.key)
        expect(Math.abs(sample.offset! - before.offset!)).toBeLessThanOrEqual(2)
        if (atBottom) expect(sample.gap).toBeLessThanOrEqual(1)
      }
    }
  })
}
