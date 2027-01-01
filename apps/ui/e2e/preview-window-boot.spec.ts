import { expect, test, type Locator } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

function dimensions(title: Locator) {
  return title.evaluate(el => {
    const style = getComputedStyle(el)
    const close = el.querySelector('.fpw-close-btn')!.getBoundingClientRect()
    return {
      height: el.getBoundingClientRect().height, padding: style.padding, gap: style.gap,
      right: innerWidth - close.right, top: close.top, width: close.width, buttonHeight: close.height,
    }
  })
}

for (const theme of ['light', 'dark'] as const) {
  test(`文件预览启动壳、主题就绪和正式顶栏保持一致 · ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    await page.addInitScript(() => {
      Object.assign(window, { guguPreviewWindow: {
        onStateChanged: () => () => {},
        state: async () => ({ ok:false }),
        read: () => new Promise(resolve => {
          window.addEventListener('preview-ready', () => resolve({
            ok:true, result:{ displayName:'示例.txt', ext:'txt', sourceText:'示例' },
          }), {once:true})
          document.documentElement.dataset.previewWaiting = 'true'
        }),
      } })
    })
    // 在应用样式加载前测量静态壳，避免全局间距令牌掩盖首帧跳动。
    const main = Promise.withResolvers<void>()
    await page.route(url => url.pathname === '/src/desktop/main.ts', async route => {
      await main.promise
      await route.continue()
    })
    await page.goto('/desktop.html?filePreview=1#preview-boot', { waitUntil:'domcontentloaded' })
    const boot = page.locator('#preview-boot .fpw-title')
    await expect(boot).toBeVisible()
    const first = await dimensions(boot)
    main.resolve()
    await page.waitForFunction(() => document.documentElement.dataset.previewWaiting === 'true')
    const themed = await dimensions(boot)
    const paint = (el: Element) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).borderBottomColor]
    const colors = await boot.evaluate(paint)
    await page.evaluate(() => window.dispatchEvent(new Event('preview-ready')))
    const live = page.locator('#preview-app .fpw-title')
    await expect(live).toBeVisible()
    expect(first).toEqual(await dimensions(live))
    expect(themed).toEqual(first)
    expect(colors).toEqual(await live.evaluate(paint))
  })
}
