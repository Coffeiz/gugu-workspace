import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const gateway = resolve(root, 'packages/gateway')

/**
 * 桌面 sidecar 只随包携带 gateway 的 media 子路径（见 scripts/build/prepare-sidecar.ts 对
 * dist/runtime/media 的拷贝）。agent 运行时若引用 gateway 根入口，独立制品会在装载时
 * 因缺少 dist/index.js 而启动失败。
 */
describe('agent 运行时的 gateway 依赖边界', () => {
  it('引用的 gateway 出口都落在 sidecar 随包携带的 media 目录内', async () => {
    const source = await readFile(resolve(root, 'apps/desktop/.tools/agent/runtime.mjs'), 'utf8')
    const specifiers = [...new Set([...source.matchAll(/from\s+["'](@gugu\/gateway[^"']*)["']/gu)].map(match => match[1]))]
    expect(specifiers.length).toBeGreaterThan(0)
    const manifest = JSON.parse(await readFile(resolve(gateway, 'package.json'), 'utf8')) as
      { exports: Record<string, string> }
    for (const specifier of specifiers) {
      const subpath = '.' + specifier.slice('@gugu/gateway'.length)
      const target = manifest.exports[subpath]
      expect(target, `${specifier} 缺少包导出`).toBeTruthy()
      expect(target).toContain('./dist/runtime/media/')
      const file = await stat(resolve(gateway, target))
      expect(file.isFile()).toBe(true)
    }
  })
})
