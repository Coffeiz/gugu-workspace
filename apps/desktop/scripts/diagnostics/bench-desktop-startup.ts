import { createRequire } from 'node:module'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir, platform } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'
const soak = process.argv[2] === '--soak'
const roots = process.argv.slice(soak ? 3 : 2).map(value => resolve(value))
const [baseline, candidate = soak ? baseline : undefined] = roots
if (platform() !== 'darwin' || roots.length !== (soak ? 1 : 2) || !baseline || !candidate || (!soak && baseline === candidate))
  throw new Error('请传入两个已构建的 macOS 桌面仓库路径，先基线后候选')
const require = createRequire(join(baseline, 'apps/desktop/package.json'))
const { _electron: electron } = require('playwright') as typeof import('playwright')
// macOS SDK rusage_info_v0 的 UUID 后第 8 个 uint64 为物理占用。
// 只返回合计和覆盖数，不把 PID、启动参数或环境写入报告。
const physical = `
import ctypes,sys
lib=ctypes.CDLL('/usr/lib/libproc.dylib')
values=(ctypes.c_uint64*12)()
total=count=0
for pid in sys.argv[1:]:
    if lib.proc_pid_rusage(int(pid),0,ctypes.byref(values))==0:
        total+=values[9]
        count+=1
print(total,count)
`
function sampleTree(root: number) {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' })
    .trim().split('\n').map(row => row.trim().split(/\s+/).map(Number) as [number, number, number])
  if (!rows.some(([pid]) => pid === root)) throw Error('采样期间桌面进程已退出')
  const descendants = new Set([root])
  let size: number
  do {
    size = descendants.size
    for (const [pid, parent] of rows) if (descendants.has(parent)) descendants.add(pid)
  } while (descendants.size !== size)
  const rss = rows.reduce((sum, [pid, , rss]) => sum + (descendants.has(pid) ? rss : 0), 0)
  const [bytes, count] = execFileSync('/usr/bin/python3', ['-c', physical, ...Array.from(descendants, String)],
    { encoding: 'utf8' }).trim().split(' ').map(Number)
  if (count !== descendants.size || !bytes) throw Error('物理占用采集不完整')
  return { rss, bytes, count, processes: descendants.size }
}
async function endurance(app: import('playwright').ElectronApplication, page: import('playwright').Page, pid: number) {
  const id = await page.evaluate(async () => {
    const bridge = (globalThis as { guguDesktop?: import('@gugu/desktop-contracts').DesktopBridge }).guguDesktop!
    const reply = await bridge.agentSessions({ action: 'create', title: '隔离长时验收', operationId: crypto.randomUUID() })
    if (!reply.ok || !reply.result || typeof reply.result !== 'object' || !('id' in reply.result)) throw Error('未创建隔离会话')
    return Number(reply.result.id)
  })
  const start = Date.now()
  for (let cycle = 0; cycle < 96; cycle++) {
    const due = start + cycle * 900_000
    await delay(Math.max(0, due - Date.now()))
    if (Date.now() - due > 30_000) throw Error('长时采样发生中断')
    const nav = page.locator('button.nav-item')
    for (const index of [1, 2, 0]) {
      await nav.nth(index).evaluate(button => (button as HTMLElement).click())
      await delay(1000)
      if (!await nav.nth(index).evaluate(button => button.classList.contains('active'))) throw Error('页面未完成切换')
    }
    const sent = await page.evaluate(async session => {
      const bridge = (globalThis as { guguDesktop?: import('@gugu/desktop-contracts').DesktopBridge }).guguDesktop!
      const result = await bridge.agentSessions({ action: 'send', id: session, text: '/workspace', operationId: crypto.randomUUID() })
      return result.ok && Array.isArray(result.result) && result.result.length > 0
    }, id)
    if (!sent) throw Error('本地指令回执缺失')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.hide())
    const idle = Date.now()
    process.stdout.write(JSON.stringify({ cycle, phase: 'idle', ms: idle - start }) + '\n')
    const series = []
    for (let sample = 660; sample <= 690; sample++) {
      await delay(Math.max(0, idle + sample * 1000 - Date.now()))
      series.push({ ms: Date.now() - start, ...sampleTree(pid) })
    }
    process.stdout.write(JSON.stringify({ cycle, phase: 'steady', series }) + '\n')
  }
  await delay(Math.max(0, start + 86_400_000 - Date.now()))
  process.stdout.write(JSON.stringify({ phase: 'end', ms: Date.now() - start, ...sampleTree(pid) }) + '\n')
}

for (let round = 1; round <= (soak ? 1 : 3); round++) {
  for (const [label, root] of [['baseline', baseline], ['candidate', candidate]] as const) {
    if (soak && label === 'baseline') continue
    const dir = await mkdtemp(join(tmpdir(), 'gugu-perf2-smoke-'))
    await writeFile(join(dir, '.gugu-smoke'), 'gugu-desktop-smoke-v1')
    let app: import('playwright').ElectronApplication | undefined
    try {
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
        !/^(NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE|GUGU_DESKTOP_.*)$/i.test(name)))
      const started = performance.now()
      app = await electron.launch({ executablePath: process.env.PERF_ELECTRON_PATH || require('electron'), args: [join(root, 'apps/desktop'), '--smoke'],
        env: { ...env, GUGU_DESKTOP_TEST_DIRECTORY: dir, PATH: '/usr/bin:/bin' }, timeout: 30_000 })
      app.process().once('exit', (code, signal) => {
        process.stderr.write(JSON.stringify({ label, round, code, signal, elapsed: Math.round(performance.now() - started) }) + '\n')
      })
      const page = await app.firstWindow()
      await page.waitForFunction(async () => {
        const bridge = (globalThis as { guguDesktop?: import('@gugu/desktop-contracts').DesktopBridge }).guguDesktop
        return (await bridge?.projectBoard('active', 0))?.ok === true
      })
      const ready = Math.round(performance.now() - started)
      const series = []
      const pid = app.process().pid
      if (pid === undefined) throw new Error('无法获得 Electron 主进程编号')
      if (soak) {
        await endurance(app, page, pid)
        continue
      }
      for (let sample = 1; sample <= 90; sample++) {
        await delay(Math.max(0, started + sample * 1000 - performance.now()))
        series.push({ ms: Math.round(performance.now() - started), ...sampleTree(pid) })
      }
      process.stdout.write(JSON.stringify({ label, round, ready, series }) + '\n')
    } finally {
      try { await app?.close() }
      finally { await rm(dir, { recursive: true, force: true }) }
    }
  }
}
