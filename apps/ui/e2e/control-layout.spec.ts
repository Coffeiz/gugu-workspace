import { test, expect, type Locator } from '@playwright/test'

test.use({ storageState: { cookies: [], origins: [] } })

// 同时检查高度与上下沿，防止两个组件各自尺寸正确却在同一行错位。
async function aligned(left: Locator, right: Locator, height = 36) {
  await expect(left).toBeVisible()
  await expect(right).toBeVisible()
  const [a, b] = await Promise.all([left.boundingBox(), right.boundingBox()])
  expect(a!.height).toBe(height)
  expect(b!.height).toBe(a!.height)
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(1)
}

for (const width of [360, 1280]) {
  test(`项目、设置和管理表单同行等高，菜单使用紧凑行（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/e2e/fixtures/control-layout.html')
    const contact = page.locator('.project-contact-select button')
    const location = page.locator('.agent-settings .setting').filter({ has: page.locator('.select-popup') })
    const send = page.locator('.admin-main .send-row')
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
      await aligned(contact, page.locator('.drp-input'))
      await aligned(location.locator('.select-popup-trigger'), location.locator('.app-action-button'), 30)
      await aligned(send.locator('input'), send.locator('button'))
      await expect(page.locator('.desktop-log-actions button').first()).toHaveCSS('height', '30px')
      await expect(page.locator('.controls .segment-tab').first()).toHaveCSS('height', '30px')
      const server = page.locator('.account-server-choice').getByRole('tab')
      await expect(server.first()).toHaveCSS('height', '30px')
      await server.last().click()
      await expect(server.last()).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('.account-panel input[inputmode=url]')).toHaveCSS('height', '30px')
      const label = page.locator('.account-login-field').first().locator('.form-field-title')
      await expect(label).toHaveCSS('font-size', '12px')
      await expect(label).toHaveCSS('font-weight', '600')
      const sample = page.locator('.settings-controls .actions').filter({ has: page.locator('input') })
      await aligned(sample.locator('.app-action-button').first(), sample.locator('.app-action-button').last(), 30)
      if (width > 360) await aligned(sample.locator('input'), sample.locator('.select-popup-trigger'), 30)
      await server.first().click()
      await expect(page.locator('.account-panel input[inputmode=url]')).toHaveCount(0)
      const auth = page.locator('.account-auth-buttons button')
      await aligned(auth.first(), auth.last(), 30)
      await contact.click()
      const items = page.locator('.select-popup-host .popup-menu-item')
      await expect(items).toHaveCount(2)
      await expect(items.first()).toHaveCSS('height', '30px')
      await expect(items.last()).toHaveCSS('height', '30px')
      await items.last().click()
      await expect(items).toHaveCount(0)
    }
  })
}

test('MCP 表单的单行输入与协议选项使用相同的高度和字号', async ({ page }) => {
  await page.goto('/e2e/fixtures/control-layout.html?mcp')
  const row = page.locator('.skill-form .form-row')
  const input = row.locator('input')
  await expect(input).toHaveCSS('font-size', '13px')
  await expect(row.locator('button.select-popup-trigger')).toHaveCSS('font-size', '13px')
  await aligned(input, row.locator('button.select-popup-trigger'))
})

test('右键和搜索单行选项紧凑对齐，选中不跳动，长菜单允许撑高', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto('/e2e/fixtures/control-layout.html?menus')
  const items = page.locator('.ctx-menu .popup-menu-item')
  await expect(items).toHaveCount(3)
  await expect(page.locator('.search-list-item')).toHaveCSS('height', '30px')
  await expect(items.first()).toHaveCSS('height', '30px')
  await expect(items.nth(1)).toHaveCSS('height', '30px')
  await expect(items.nth(1)).toHaveCSS('font-weight', '500')
  await expect(items.first()).toHaveCSS('font-size', '13px')
  expect(await items.last().evaluate(el => el.clientHeight)).toBeGreaterThan(30)
})

test('个人设置在长短页面间切换时对齐右边缘，输入和操作统一紧凑高度', async ({ page }) => {
  await page.goto('/e2e/fixtures/control-layout.html?settings')
  const auth = page.locator('.account-auth-buttons button')
  const password = page.locator('form.pm-section .pm-save-btn')
  const file = page.locator('.pm-content-body .select-popup-trigger')
  for (const width of [690, 360]) {
    await page.setViewportSize({ width, height: 900 })
    await aligned(auth.first(), auth.last(), 30)
    const boxes = await Promise.all([auth.first(), auth.last(), password, file].map(async el => {
      await expect(el).toHaveCSS('height', '30px')
      return (await el.boundingBox())!
    }))
    const [register, login, change, select] = boxes
    expect(register.width).toBe(login.width)
    expect(login.x - register.x - register.width).toBe(4)
    for (const input of await page.locator('.pm-content-body input.form-input').all()) {
      await expect(input).toHaveCSS('height', '30px')
    }
    for (const box of [change, select]) {
      expect(Math.abs(box.x + box.width - login.x - login.width)).toBeLessThan(1)
    }
  }
})

test('独立登录和注册标题与关闭按钮居中，操作按钮紧凑等高', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 800 })
  await page.goto('/e2e/fixtures/control-layout.html?login')
  const dialog = page.getByRole('dialog')
  const actions = dialog.locator('.account-auth-buttons button')
  for (const name of ['登录', '注册']) {
    const title = dialog.getByRole('heading', { name })
    await expect(title).toBeVisible()
    const heading = (await title.boundingBox())!
    const close = (await dialog.locator('.app-close-button').boundingBox())!
    expect(Math.abs(heading.y + heading.height / 2 - close.y - close.height / 2)).toBeLessThan(1)
    await aligned(actions.first(), actions.last(), 30)
    await expect(dialog.locator('input.form-input').first()).toHaveCSS('height', '36px')
    const [left, right] = await actions.evaluateAll(items => items.map(el => el.getBoundingClientRect()))
    expect(right.left - left.right).toBe(4)
    if (name === '登录') await actions.first().click()
  }
})

test('项目悬浮操作没有泛光，归档与删除沿用项目工具栏配色', async ({ page }) => {
  await page.goto('/e2e/fixtures/control-layout.html?project-actions')
  await page.addStyleTag({ content: 'button { transition: none !important }' })
  const buttons = page.locator('.float-actions button')
  const entries = page.locator('.project-collection-actions button')
  await expect(buttons).toHaveCount(3)
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    for (const [index, button] of (await buttons.all()).entries()) {
      await page.mouse.move(0, 0)
      await expect(button).toHaveCSS('width', '36px')
      await expect(button).toHaveCSS('height', '36px')
      await expect(button).toHaveCSS('box-shadow', 'none')
      if (index > 0) {
        const entry = entries.nth(index - 1)
        for (const prop of ['color', 'background-color', 'border-top-color']) {
          await expect(button).toHaveCSS(prop, await entry.evaluate((el, key) => getComputedStyle(el).getPropertyValue(key), prop))
        }
      }
      await button.hover()
      await expect(button).toHaveCSS('box-shadow', 'none')
    }
  }
})

test('桌面、Web 和管理端的上置标题与单行输入复用同一排版', async ({ page }) => {
  await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ json: {} }))
  for (const [query, group] of [
    ['web-login', '.auth-page .field'],
    ['admin-login', '.admin-login .field'],
    ['config', '.config-field'],
    ['settings', '.account-login-field'],
    ['mcp', '.form-field'],
    ['', '.admin-main .field-control:has(input)'],
  ]) {
    await page.goto('/e2e/fixtures/control-layout.html?' + query)
    const field = page.locator(group).first()
    const label = field.locator('label, span').first()
    const input = field.locator('input').first()
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
      await expect(label).toHaveCSS('font-size', '12px')
      await expect(label).toHaveCSS('font-weight', '600')
      const heading = await label.evaluate(el => {
        const sample = document.createElement('span')
        sample.style.color = 'var(--content-heading)'
        el.append(sample)
        const color = getComputedStyle(sample).color
        sample.remove()
        return color
      })
      await expect(label).toHaveCSS('color', heading)
      const [top, bottom] = await Promise.all([label.boundingBox(), input.boundingBox()])
      expect(bottom!.y - top!.y - top!.height).toBeCloseTo(4, 0)
      await expect(input).toHaveCSS('height', ['config', 'settings'].includes(query) ? '30px' : '36px')
      await expect(input).toHaveCSS('font-size', '13px')
      await expect(input).toHaveCSS('font-weight', '400')
    }
  }
})

test('单行菜单高度 30px，相邻行只留一份 1px 间距或分隔线', async ({ page }) => {
  for (const [query, trigger, selector] of [
    ['sort', '.sort-selector button', '.sort-menu-item'],
    ['admin-options', '.select-popup-trigger', '.asel-popup .popup-menu-item'],
    ['models', '', '[role=option]'],
    ['account-options', 'button[aria-label="账号"]', '.settings-menu-item'],
    ['menus', '', '.ctx-menu .popup-menu-item'],
  ]) {
    await page.goto('/e2e/fixtures/control-layout.html?' + query)
    if (trigger) await page.locator(trigger).click()
    const options = page.locator(selector)
    await expect(options.nth(1)).toBeVisible()
    await expect.poll(async () => options.evaluateAll(items => {
      const [first, second] = items.map(el => el.getBoundingClientRect())
      return [first.height, second.height, second.top - first.bottom]
    }), { message: query }).toEqual([30, 30, 1])
  }
})

test('纯图标操作保持方形，悬停、禁用和翻页不改变尺寸', async ({ page }) => {
  await page.goto('/e2e/fixtures/control-layout.html?icons')
  const remove = page.getByRole('button', { name: '删除示例' })
  const edit = page.getByRole('button', { name: '编辑示例' })
  const refresh = page.getByRole('button', { name: '刷新示例' })
  const next = page.getByRole('button', { name: '下一页' })
  const previous = page.getByRole('button', { name: '上一页' })
  async function square(button: Locator, side: number) {
    await expect(button).toBeVisible()
    expect(await button.boundingBox()).toMatchObject({ width: side, height: side })
    await expect(button).toHaveCSS('padding', '0px')
  }
  await remove.hover()
  await square(remove, 30)
  await square(edit, 36)
  await remove.click()
  await expect(page.getByRole('status')).toContainText('删除示例')
  await page.getByRole('button', { name: '启用按钮和胶囊' }).click()
  await expect(remove).toBeDisabled()
  await square(remove, 30)
  await expect(previous).toBeDisabled()
  await square(next, 30)
  await square(refresh, 36)
  await next.click()
  await expect(next).toBeDisabled()
  await expect(refresh).toBeDisabled()
  await square(refresh, 36)
  await previous.click()
  await expect(refresh).toBeEnabled()
})

for (const host of ['desktop', 'web', 'admin']) {
  test(`${host} 能力设置的选择器、输入和多个操作等高，窄屏换行后保持间距`, async ({ page }) => {
    await page.route(url => url.pathname.startsWith('/api/'), route => route.fulfill({ json: { items: [] } }))
    const admin = host === 'admin'
    await page.goto('/e2e/fixtures/control-layout.html?' + (admin ? 'config' : host + '-permissions'))
    const rows = page.locator(admin ? '.provider-input-row, .card-actions, .toggle-group' : '.capability-editor')
    await expect(rows).toHaveCount(admin ? 4 : 2)
    if (!admin) {
      await expect(page.locator('.smtp-section')).toHaveCount(host === 'web' ? 1 : 0)
      await page.locator('.capability-editor .select-popup-trigger').last().click()
      await page.getByText('DeepSeek', { exact: true }).click()
      await page.locator('.capability-editor input').last().fill('example')
    }
    for (const width of [1000, 420, 350]) {
      await page.setViewportSize({ width, height: 1100 })
      for (const theme of ['light', 'dark']) {
        await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
        const controls = page.locator('input.form-input, button.select-popup-trigger, button.app-action-button')
        for (const control of await controls.all()) await expect(control).toHaveCSS('height', '30px')
        for (const row of await rows.all()) {
          const boxes = await row.locator('button, input').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))
          expect(boxes.length).toBeGreaterThanOrEqual(2)
          for (const [i, box] of boxes.entries()) {
            expect(box.right).toBeLessThanOrEqual(width)
            expect(box.height).toBe(30)
            if (!i) continue
            const prev = boxes[i - 1]
            if (width === 1000 || box.top < prev.bottom) {
              expect(box.top).toBeCloseTo(prev.top, 0)
              expect(box.left - prev.right).toBeCloseTo(4, 0)
            }
          }
        }
      }
    }
  })
}
