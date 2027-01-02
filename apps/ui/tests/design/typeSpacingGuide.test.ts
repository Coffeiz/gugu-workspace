// @vitest-environment jsdom
import { createApp } from 'vue'
import { expect, it } from 'vitest'
import TypeSpacingGuide from '@/views/Design/components/TypeSpacingGuide.vue'

it('设计页按当前主题读取字号、字重和行距，避免示例数值与令牌失同步', () => {
  const style = document.createElement('style')
  style.textContent = ':root { --font-size-ui: 13.5px; --font-weight-medium: 520; --option-gap: 1.5px; --space-sm: 8.5px; }'
  document.head.append(style)
  const host = document.createElement('div')
  const app = createApp(TypeSpacingGuide)
  try {
    app.mount(host)
    for (const value of ['13.5px', '520', '1.5px', '8.5px']) expect(host.textContent).toContain(value)
  } finally {
    app.unmount()
    style.remove()
  }
})
