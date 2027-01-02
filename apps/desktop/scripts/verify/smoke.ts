import { _electron as electron } from 'playwright'
import { expect } from 'playwright/test'
import type { ElectronApplication } from 'playwright'
import type { DesktopBridge } from '@gugu/desktop-contracts'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'

const desktop = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const require = createRequire(import.meta.url)
const appIndex = process.argv.indexOf('--app'),
  executable = appIndex >= 0 ? process.argv[appIndex + 1] : undefined
if (appIndex >= 0 && (!executable || !existsSync(executable)))
  throw new Error('打包应用路径无效')
const temporary = mkdtempSync(join(tmpdir(), 'gugu-electron-smoke-'))
writeFileSync(join(temporary, '.gugu-smoke'), 'gugu-desktop-smoke-v1')
console.log('冒烟阶段：准备隔离应用')
let isolatedExecutable: string | undefined
if (executable) {
  const source = resolve(executable)
  if (process.platform === 'darwin') {
    const application = resolve(source, '../../..')
    if (!application.endsWith('.app')) throw new Error('macOS 应用目录无效')
    cpSync(application, join(temporary, 'application.app'), {
      recursive: true,
      verbatimSymlinks: true,
    })
    isolatedExecutable = join(
      temporary,
      'application.app/Contents/MacOS',
      source.split('/').at(-1)!,
    )
  } else {
    cpSync(dirname(source), join(temporary, 'application'), {
      recursive: true,
      verbatimSymlinks: true,
    })
    isolatedExecutable = join(
      temporary,
      'application',
      source.slice(dirname(source).length + 1),
    )
  }
}
let application: ElectronApplication | undefined
const failures: string[] = []
async function closeApplication() {
  const current = application
  application = undefined
  if (!current) return
  const child = current.process()
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
  // 主动触发主进程真实退出链路（before-quit -> disposeWorkspace -> app.quit），
  // 避免 Playwright page.close() 只关闭 webContents 或托盘驻留导致 window-all-closed 不触发。
  void current.evaluate(({ app }) => { app.quit() }).catch(() => {})
  // 主进程清理卡住时自身会限时结束（15 秒强杀）；测试进程再保留一个总超时兜底。
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      exited,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Electron 冒烟应用退出超时（30 秒）')), 30_000)
      }),
    ])
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

async function launch() {
  const env: Record<string, string> = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' &&
        !/^(NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE)$/i.test(entry[0]),
    ),
  )
  env.GUGU_DESKTOP_TEST_DIRECTORY = temporary
  // 证明运行时不依赖系统 Node/Python，也不借用开发 PATH。
  env.PATH =
    process.platform === 'win32'
      ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
      : '/usr/bin:/bin'
  application = await electron.launch({
    executablePath: isolatedExecutable ?? require('electron'),
    args: isolatedExecutable ? ['--smoke'] : [desktop, '--smoke'],
    env,
    timeout: 45_000,
  })
  const page = await application.firstWindow({ timeout: 30_000 })
  page.on('pageerror', () => failures.push('renderer-error'))
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) failures.push('unexpected-network')
  })
  await expect.poll(() => page.evaluate(() =>
    (globalThis as { guguDesktop?: DesktopBridge }).guguDesktop?.projectBoard('active', 0)),
  { timeout: 30_000 }).toMatchObject({ ok: true })
  return page
}
let primaryError: unknown
let hasPrimaryError = false
function recordError(error: unknown, label: string) {
  if (!hasPrimaryError) {
    primaryError = error
    hasPrimaryError = true
    return
  }
  const detail = error instanceof Error ? error.message : String(error)
  console.error(`冒烟附带失败（${label}）：${detail}`)
  if (primaryError instanceof Error) {
    primaryError.message += `（附带失败：${label}: ${detail}）`
  }
}
try {
  console.log('冒烟阶段：启动并检查渲染隔离')
  const page = await launch()
  const boundary = await page.evaluate(() => ({
    node: typeof (globalThis as Record<string, unknown>).require,
    process: typeof (globalThis as Record<string, unknown>).process,
    bridge: Object.keys(
      (globalThis as Record<string, unknown>).guguDesktop as object,
    ).sort(),
  }))
  expect(boundary).toEqual({
    node: 'undefined',
    process: 'undefined',
    bridge: expect.arrayContaining(['clients', 'createClient', 'createProject', 'projectBoard', 'receipt', 'sandboxStatus']),
  })
  console.log('冒烟阶段：创建项目和联系人')
  const created = await page.evaluate(async () => {
    const bridge = (globalThis as { guguDesktop?: DesktopBridge }).guguDesktop!
    return {
      project: await bridge.createProject('本地回归项目😀'),
      contact: await bridge.createClient({ name: '合成联系人小北' }),
    }
  })
  expect(created).toMatchObject({
    project: { ok: true, result: { name: '本地回归项目😀' } },
    contact: { ok: true, result: { name: '合成联系人小北' } },
  })
  console.log('冒烟阶段：验证渲染器无法打开应用内弹窗')
  // 使用不会转交系统浏览器的目标，仍验证 Electron 窗口拦截。
  expect(await page.evaluate(() => window.open('about:blank') === null)).toBe(true)
  expect(application!.windows()).toHaveLength(1)
  mkdirSync(join(desktop, '.tools'), { recursive: true })
  await page.screenshot({ path: join(desktop, '.tools/electron-smoke.png') })
  console.log('冒烟阶段：关闭首次启动的应用')
  await closeApplication()
  const { local } = JSON.parse(readFileSync(join(temporary, 'workspace-registry.json'), 'utf8')) as { local: string }
  expect(existsSync(join(temporary, 'Gugu-data', 'local', '.agent', 'memories'))).toBe(true)
  const db = new DatabaseSync(join(temporary, local, 'core.db'), { readOnly: true })
  let operation: string
  try {
    operation = (
      db
        .prepare(
          "SELECT operation_id FROM core_operation_receipts WHERE method='projects.create'",
        )
        .get() as { operation_id: string }
    ).operation_id
  } finally {
    db.close()
  }
  console.log('冒烟阶段：重启并核对持久化与回执')
  const reopened = await launch()
  const restored = await reopened.evaluate(async () => {
    const bridge = (globalThis as { guguDesktop?: DesktopBridge }).guguDesktop!
    return { projects: await bridge.projectBoard('active', 0), contacts: await bridge.clients() }
  })
  expect(restored.projects).toMatchObject({
    ok: true, result: { items: expect.arrayContaining([expect.objectContaining({ name: '本地回归项目😀' })]) },
  })
  expect(restored.contacts).toMatchObject({
    ok: true, result: expect.arrayContaining([expect.objectContaining({ name: '合成联系人小北' })]),
  })
  const receipt = await reopened.evaluate(async (id) => {
    const bridge = (globalThis as Record<string, unknown>).guguDesktop as {
      receipt(id: string): Promise<unknown>
    }
    return bridge.receipt(id)
  }, operation)
  expect(receipt).toMatchObject({
    ok: true,
    result: {
      method: 'projects.create',
      result: { name: '本地回归项目😀', version: 1 },
    },
  })
  expect(failures).toEqual([])
  console.log('冒烟阶段：关闭重启后的应用')
  await closeApplication()
  console.log(
    JSON.stringify({
      status: 'passed',
      packaged: Boolean(executable),
      checks: [
        'renderer-boundary',
        'typed-bridge',
        'project-client-create',
        'navigation-denied',
        'restart-persistence',
        'receipt',
        'isolated-path',
      ],
    }),
  )
} catch (error) {
  primaryError = error
  hasPrimaryError = true
} finally {
  try {
    await closeApplication()
  } catch (error) {
    recordError(error, '关闭应用')
  }
  try {
    if (dirname(temporary) !== tmpdir()) throw new Error('冒烟清理范围无效')
    rmSync(temporary, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 150,
    })
  } catch (error) {
    recordError(error, '清理临时目录')
  }
  if (hasPrimaryError) throw primaryError
}
