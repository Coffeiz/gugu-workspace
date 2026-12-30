// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { tokenCatalog } from '@/views/Design/data/tokenCatalog'

describe('设计令牌目录契约', () => {
  it('公开常用排版和间距档位，选项与面板间距单独维护', () => {
    const names = tokenCatalog.map(token => token.variable)
    expect(names).toEqual(expect.arrayContaining([
      ...['xs', 'sm', 'ui', 'md', 'lg', 'xl'].map(size => '--font-size-' + size),
      ...['regular', 'medium', 'semibold', 'bold'].map(weight => '--font-weight-' + weight),
      ...['xs', 'sm', 'md', 'lg', 'xl'].map(space => '--space-' + space),
      ...['xs', 'sm', 'md', 'lg'].map(size => '--control-height-' + size),
      '--option-gap', '--page-panel-gap', '--settings-divider-gap',
    ]))
    expect(tokenCatalog.filter(token => token.variable.startsWith('--radius-') && token.variable !== '--radius-pill' && token.variable !== '--radius-compact')).toHaveLength(4)
  })

  it('目录只保存展示元数据，不复制令牌实际值', () => {
    expect(tokenCatalog.every(token => !('value' in token))).toBe(true)
    expect(new Set(tokenCatalog.map(token => token.variable)).size).toBe(tokenCatalog.length)
  })

  it('全局复选框 paint 契约公开为标准组件令牌', () => {
    const checkboxTokens = tokenCatalog.filter(token => token.variable.startsWith('--control-checkbox-'))
    expect(checkboxTokens.map(token => token.variable)).toEqual(expect.arrayContaining([
      '--control-checkbox-size',
      '--control-checkbox-radius',
      '--control-checkbox-border-width',
      '--control-checkbox-bg',
      '--control-checkbox-border',
      '--control-checkbox-border-hover',
      '--control-checkbox-bg-checked',
      '--control-checkbox-border-checked',
      '--control-checkbox-mark',
      '--control-checkbox-shadow',
    ]))
  })
})
