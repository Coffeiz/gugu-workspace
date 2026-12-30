import { expect, test } from 'vitest'
import { minimax } from '../../src/server/drivers/acp/minimax/index.js'
import { acpProviders } from '../../src/server/drivers/acp/providers.js'
import { products } from '../../src/server/discovery/types.js'
import { nativeProviders } from '../../src/shared/ui.js'

test('minimax ACP 驱动注册与元数据契约完整', () => {
  expect(nativeProviders.minimax).toMatchObject({
    name: 'MiniMax Code',
    command: 'mcode',
    protocol: 'acp',
    activation: 'automatic',
    effort: 'config',
    switchWorkspace: false,
    approvals: ['confirm', 'smart', 'full'],
    nativeDelete: false,
    syncCatalog: false,
  })
  expect(products.minimax).toEqual({
    app: 'MiniMax Code',
    bundle: 'com.minimax.agent.cn',
    macEntry: 'mcode',
    windowsEntry: 'mcode.exe',
  })
  expect(acpProviders.minimax).toBe(minimax)
  expect(minimax.args('confirm')).toEqual(['acp', '--profile', 'gugu'])
  expect(minimax.args('full')).toEqual(['acp', '--profile', 'gugu'])
  expect(minimax.permission).toEqual({
    configId: 'permissionMode',
    values: { confirm: 'default', smart: 'auto', full: 'bypassPermissions' },
  })
  expect(minimax.requireReplay).toBe(false)
})
