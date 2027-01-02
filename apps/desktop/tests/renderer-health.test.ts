import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { createRuntimeLog } from '@gugu/log/runtime'
import { observeMainRenderer } from '../src/main/log/index.js'

it('主窗口无响应只记录一次，恢复计时，渲染进程异常退出后不误报恢复', () => {
  const contents = new EventEmitter()
  const records: string[] = []
  const report = createRuntimeLog({ regular: line => records.push(line), diagnostic: () => {}, hostKind: 'desktop' })
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100)
  try {
    observeMainRenderer(contents as unknown as Electron.WebContents, report)
    contents.emit('responsive')
    contents.emit('unresponsive')
    clock.mockReturnValue(800)
    contents.emit('unresponsive')
    clock.mockReturnValue(1100)
    contents.emit('responsive')
    contents.emit('unresponsive')
    contents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 9, extra: '不应输出' })
    contents.emit('responsive')
    contents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 })
    report('host.gpu_exit', { code: '不应输出', exitCode: 3 })
    expect(records.join('')).not.toContain('不应输出')
    expect(records.map(line => {
      const { event, attributes } = JSON.parse(line)
      return [event, attributes]
    })).toEqual([
      ['host.renderer_unresponsive', undefined],
      ['host.renderer_responsive', { elapsedMs: 1000 }],
      ['host.renderer_unresponsive', undefined],
      ['host.renderer_exit', { code: 'oom', exitCode: 9 }],
      ['host.gpu_exit', undefined],
    ])
  } finally {
    clock.mockRestore()
  }
})
