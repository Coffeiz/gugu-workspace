import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { Discovery, Missing } from '../src/server/discovery/index.js'
import { DiscoveryCache } from '../src/server/discovery/cache.js'
import { nodeEntry } from '../src/server/discovery/executable.js'
import { registeredPaths, windowsCandidates, windowsEntries, windowsSelectedEntries } from '../src/server/discovery/windows.js'
import { macEntry } from '../src/server/discovery/macos.js'
import { linuxBins } from '../src/server/discovery/linux.js'

const dirs: string[] = []
function temp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), '测试 client ')))
  dirs.push(root)
  return root
}
afterEach(() => {
  for (const root of dirs.splice(0)) rmSync(root, { recursive: true, force: true })
})

const slash = (file: string) => file.replaceAll('\\', '/')
it.each([
  ['workbuddy', 'WorkBuddy', 'resources/app.asar.unpacked/cli/bin/codebuddy'],
  ['codex', 'Codex', 'resources/codex.exe'],
  ['antigravity', 'Google Antigravity', 'bin/agy.exe'],
  ['dsh', 'DeepSeek Harness', 'resources/runtime/cli/bin/dsh.exe'],
] as const)('Windows 从注册表、用户目录和快捷方式定位 %s，保留非系统盘和空格', async (id, name, entry) => {
  const lookup = async (key: typeof id, links: boolean) => registeredPaths(key,
    links ? name + '|E:/自定义 安装/' + name + '.exe' : name + '|"D:/应用 A/' + name + '.exe",0\r\n无关应用|C:/其他')
  const env = { LOCALAPPDATA: 'C:/用户', 'ProgramFiles(x86)': 'C:/Program Files (x86)' }
  const paths = (await Array.fromAsync(windowsCandidates(id, ['H:/bin', '.', '//host/share'], env, lookup))).map(slash)
  expect(paths).toContain('H:/bin/' + entry)
  expect(paths).toContain('D:/应用 A/' + entry)
  expect(paths).toContain('E:/自定义 安装/' + entry)
  expect(paths.some(p => p.startsWith('C:/用户/Programs/'))).toBe(true)
  expect(paths.some(p => p.startsWith('C:/Program Files (x86)/'))).toBe(true)
  expect(paths.every(p => /^[A-Z]:\//.test(p))).toBe(true)
  expect(paths.indexOf('D:/应用 A/' + entry)).toBeLessThan(paths.indexOf('E:/自定义 安装/' + entry))
})

it('Windows 排除远程、相对路径、命令参数和其他产品', () => {
  expect(registeredPaths('codex', ['Codex|//host/share', 'Codex|./codex.exe', 'Codex|"C:/codex.exe" --run',
    'Codex|C:/codex.exe --run', 'Codex|C:/codex.exe|other', 'WorkBuddy|C:/app'].join('\n'))).toEqual([])
})

it('Windows npm 只解析真实入口，不运行命令包装脚本', () => {
  for (const arch of ['arm64', 'x64']) {
    const files = windowsEntries('codex', 'D:/npm', arch).map(slash)
    const cpu = arch === 'arm64' ? 'aarch64' : 'x86_64'
    expect(files.filter(p => p.endsWith('codex-win32-' + arch + '/vendor/' + cpu + '-pc-windows-msvc/codex/codex.exe'))).toHaveLength(2)
    expect(files.every(p => p.endsWith('.exe'))).toBe(true)
  }
  const entry = windowsEntries('dsh', 'D:/npm').find(p => nodeEntry('dsh', p))!
  expect(slash(entry)).toBe('D:/npm/node_modules/@deepseek-ai/dsh/lib/bin.js')
  expect(nodeEntry('dsh', 'D:/bin.js')).toBe(false)
})

it('Windows 手动选择应用时解析内置入口，拒绝错误产品和网络位置', () => {
  expect(windowsSelectedEntries('codex', 'D:/自定义/Codex.exe').map(slash)).toContain('D:/自定义/resources/codex.exe')
  expect(windowsSelectedEntries('workbuddy', 'D:/tools/WorkBuddy.exe').map(slash)).toEqual(['D:/tools/resources/app.asar.unpacked/cli/bin/codebuddy'])
  expect(windowsSelectedEntries('dsh', 'D:/npm/dsh.cmd').some(p => nodeEntry('dsh', p))).toBe(true)
  expect(windowsSelectedEntries('codex', 'D:/tools/agy.exe')).toEqual([])
  expect(windowsSelectedEntries('antigravity', '//remote/share/agy.exe')).toEqual([])
})

it('PATH 命中时不启动注册表和快捷方式探测', async () => {
  const lookup = vi.fn(async () => [])
  for await (const entry of windowsCandidates('antigravity', ['D:/bin'], {}, lookup)) {
    expect(slash(entry)).toBe('D:/bin/agy.exe')
    break
  }
  expect(lookup).not.toHaveBeenCalled()
})

it('macOS 自定义应用目录和 Linux 用户安装入口', () => {
  expect(slash(macEntry('workbuddy', '/Apps A/WorkBuddy.app'))).toBe('/Apps A/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/bin/codebuddy')
  expect(linuxBins('dsh', '/home/test').map(slash)).toContain('/home/test/.npm-global/bin')
})

it('手动定位须经宿主复核，重启后复用，失效时重新发现，并发共用一次探测', async () => {
  const root = temp()
  const file = join(root, process.platform === 'win32' ? 'agy.exe' : 'agy')
  writeFileSync(file, '', { mode: 0o700 })
  const cache = new DiscoveryCache(root)
  const discovery = new Discovery(cache)
  await expect(discovery.select('dsh', file, () => {})).rejects.toBeInstanceOf(Missing)
  await expect(discovery.select('antigravity', file, () => { throw new Error('账号已切换') })).rejects.toThrow('账号已切换')
  expect(cache.read('antigravity').preferred).toBeUndefined()
  await discovery.select('antigravity', file, () => {})
  const task = discovery.resolve('antigravity')
  expect(discovery.resolve('antigravity')).toBe(task)
  expect(await task).toBe(file)
  expect(cache.read('antigravity').last).toBeUndefined()
  discovery.connected('antigravity', file)
  const restart = new DiscoveryCache(root)
  expect(restart.read('antigravity')).toMatchObject({ preferred: file, last: file })
  const other = join(temp(), process.platform === 'win32' ? 'agy.exe' : 'agy')
  writeFileSync(other, '', { mode: 0o700 })
  rmSync(file)
  restart.save('antigravity', { last: other })
  expect(await new Discovery(restart).resolve('antigravity')).toBe(other)
  expect(restart.read('antigravity').preferred).toBeUndefined()
})

it.each(['codex','dsh','antigravity','workbuddy'] as const)('%s 旧会话按原身份认领一次，搬迁和重启后保持绑定，隔离不同账号及配置', id => {
  const root = temp()
  const legacy = createHash('sha256').update(JSON.stringify([id, 'old', 'user'])).digest('hex')
  const cache = new DiscoveryCache(root, (_, instance) => instance === legacy)
  expect(cache.instance(id, 'old', 'user', 'profile')).toBe(legacy)
  const restart = new DiscoveryCache(root, () => true)
  expect(restart.instance(id, 'new', 'user', 'profile')).toBe(legacy)
  expect(restart.instance(id, 'old', 'user', 'different')).not.toBe(legacy)
  expect(restart.instance(id, 'old', 'other', 'profile')).not.toBe(legacy)
  const fresh = new DiscoveryCache(temp())
  expect(fresh.instance(id, 'old', 'user', 'profile')).not.toBe(legacy)
  expect(fresh.instance(id, 'old', 'user', 'profile')).toBe(fresh.instance(id, 'new', 'user', 'profile'))
})

it('检测列表允许切换已验证的入口，恢复自动时清除手选和历史优先级', async () => {
  const root = temp()
  const file = join(root, process.platform === 'win32' ? 'agy.exe' : 'agy')
  writeFileSync(file, '', { mode: 0o700 })
  const cache = new DiscoveryCache(root)
  const discovery = new Discovery(cache)
  cache.save('antigravity', { last: file })
  const options = await discovery.installations('antigravity')
  const choice = options.options.find(option => option.path === file)!
  expect(choice.kind).toBe('cli')
  await expect(discovery.selectDetected('antigravity', file, () => {})).rejects.toBeInstanceOf(Missing)
  await discovery.selectDetected('antigravity', choice.key, () => {})
  expect((await discovery.installations('antigravity')).selected).toBe(choice.key)
  await discovery.selectDetected('antigravity', '', () => {})
  expect(cache.read('antigravity')).toMatchObject({ preferred: undefined, last: undefined })
})
