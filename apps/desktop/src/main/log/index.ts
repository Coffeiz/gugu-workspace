import { createRuntimeLog } from '@gugu/log/runtime'
import { createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { createAgentLog } from '@gugu/log'
import { createLogWriter } from '@gugu/log/file'
import { diagnosticLogPolicy, regularLogPolicy } from './policy.js'

export function desktopLogSinks(userData: string) {
  const directory = join(userData, 'logs')
  return {
    regular: createLogWriter(join(directory, 'gugu.log'), regularLogPolicy),
    diagnostic: createLogWriter(join(directory, 'gugu-diag.log'), diagnosticLogPolicy),
  }
}

export function createDesktopRuntimeLog(userData: string) {
  return createRuntimeLog({ ...desktopLogSinks(userData), hostKind: 'desktop' })
}

/** 本地 Agent Run 由主进程管理落盘，renderer 与 Core RPC 的标准输出不参与写文件。 */
export function createDesktopAgentLog(userData: string) {
  const key = randomBytes(32)
  return createAgentLog({
    ...desktopLogSinks(userData),
    fingerprint: value => createHmac('sha256', key).update(value).digest('hex'),
  })
}

/** 主进程观察主窗口，渲染线程卡住时仍能记录；不读取页面内容或触发重载。 */
export function observeMainRenderer(contents: Electron.WebContents, report: ReturnType<typeof createRuntimeLog>) {
  let stalledAt: number | undefined
  contents.on('unresponsive', () => {
    if (stalledAt !== undefined) return
    stalledAt = performance.now()
    report('host.renderer_unresponsive')
  })
  contents.on('responsive', () => {
    if (stalledAt === undefined) return
    const elapsedMs = Math.round(performance.now() - stalledAt)
    stalledAt = undefined
    report('host.renderer_responsive', { elapsedMs })
  })
  contents.on('render-process-gone', (_, { reason, exitCode }) => {
    stalledAt = undefined
    if (reason !== 'clean-exit') report('host.renderer_exit', { code: reason, exitCode })
  })
}
