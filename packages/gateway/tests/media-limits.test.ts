import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { QQ_ATTACHMENT_MAX_BYTES, QQ_IMAGE_MAX_BYTES, imOutboundMediaLimits } from '../dist/runtime/media/limits.js'

test('各平台出站媒体上限保持既定数值', () => {
  assert.deepEqual(imOutboundMediaLimits, {
    qq: 100 * 1024 * 1024,
    wechat: 20 * 1024 * 1024,
    telegram: 50_000_000,
    feishu: 100 * 1024 * 1024,
  })
  assert.equal(imOutboundMediaLimits.qq, QQ_ATTACHMENT_MAX_BYTES)
  assert.equal(QQ_IMAGE_MAX_BYTES, 30 * 1024 * 1024)
})

test('limits 模块自包含，独立运行时只导入它也能解析', () => {
  // 桌面 sidecar 只打包 gateway 的 media 子路径；若该模块引入 gateway 根入口或平台实现，
  // 独立制品会在启动时因缺少模块而失败。
  const source = readFileSync(new URL('../dist/runtime/media/limits.js', import.meta.url), 'utf8')
  assert.equal(/^\s*import\s/m.test(source), false)
})
