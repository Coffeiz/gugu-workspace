import { execFile } from 'node:child_process'
import { win32 as path } from 'node:path'
import { promisify } from 'node:util'
import { nativeProviders, type NativeDriver } from '../../shared/ui.js'
import { products } from './types.js'

// 始终使用固定的系统程序与脚本。只读取安装信息和快捷方式目标，不执行注册表命令或快捷方式参数。
const registry = String.raw`
[Console]::OutputEncoding=[Text.UTF8Encoding]::new()
$ErrorActionPreference='SilentlyContinue'
$names=@('Codex','Antigravity','Google Antigravity','DeepSeek Harness','WorkBuddy')
foreach ($h in 'CurrentUser','LocalMachine') {
 foreach ($view in 'Registry64','Registry32') {
  $base=[Microsoft.Win32.RegistryKey]::OpenBaseKey($h,$view)
  $prefix='SOFTWARE\Microsoft\Windows\CurrentVersion\'
  foreach ($name in 'codex','agy','dsh','WorkBuddy','Antigravity','DeepSeek Harness') {
   $key=$base.OpenSubKey($prefix+'App Paths\'+$name+'.exe')
   if ($key) { $name+"|"+$key.GetValue(''); $key.Dispose() }
  }
  $uninstall=$base.OpenSubKey($prefix+'Uninstall')
  foreach ($id in $uninstall.GetSubKeyNames()) {
   $key=$uninstall.OpenSubKey($id)
   $name=$key.GetValue('DisplayName')
   if ($names -contains $name) {
    $name+"|"+$key.GetValue('InstallLocation')
    $name+"|"+$key.GetValue('DisplayIcon')
   }
   $key.Dispose()
  }
  $base.Dispose()
 }
}`
const shortcuts = String.raw`
[Console]::OutputEncoding=[Text.UTF8Encoding]::new()
$ErrorActionPreference='SilentlyContinue'
$ws=New-Object -ComObject WScript.Shell
foreach ($folder in 'Programs','CommonPrograms') {
 $root=[Environment]::GetFolderPath($folder)
 if ($root) {
  Get-ChildItem -LiteralPath $root -Filter '*.lnk' -File -Recurse -Depth 3 |
   Where-Object { $_.BaseName -in 'Codex','Antigravity','Google Antigravity','DeepSeek Harness','WorkBuddy','agy','dsh' } |
   ForEach-Object { $_.BaseName+"|"+$ws.CreateShortcut($_.FullName).TargetPath }
 }
}`

const pending = new Map<boolean, Promise<string>>()
function inventory(links: boolean) {
  const root = process.env.SystemRoot
  if (!root || !localPath(root)) return Promise.resolve('')
  const active = pending.get(links)
  if (active) return active
  const task = promisify(execFile)(path.join(root, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', links ? shortcuts : registry],
    { windowsHide: true, timeout: 4000, maxBuffer: 128 * 1024 })
    .then(result => result.stdout, () => '').finally(() => pending.delete(links))
  pending.set(links, task)
  return task
}

export function localPath(value: string) {
  return /^[A-Za-z]:[\\/]/.test(value) && !/[\x00-\x1f:"<>|?*]/.test(value.slice(2))
}

export function registeredPaths(id: NativeDriver, output: string) {
  const names = [products[id].app, path.parse(products[id].windowsEntry).name]
  if (id === 'antigravity') names.push('Google Antigravity')
  const result: string[] = []
  for (const line of output.split(/\r?\n/)) {
    const [name, raw, extra] = line.split('|')
    if (extra !== undefined || !raw || !names.some(n => n.toLowerCase() === name?.toLowerCase())) continue
    const location = raw.trim().replace(/,\s*-?\d+$/, '').replace(/^"([^"]+)"$/, '$1')
    if (!localPath(location) || /\.(?:exe|bat|cmd)\s/i.test(location)) continue
    result.push(/\.(exe|ico)$/i.test(location) ? path.dirname(location) : location)
  }
  return result
}

export async function windowsRoots(id: NativeDriver, links: boolean) {
  return registeredPaths(id, await inventory(links))
}

export function windowsEntries(id: NativeDriver, root: string, arch: string = process.arch) {
  if (!localPath(root)) return []
  const { windowsEntry } = products[id]
  if (id === 'workbuddy') return [path.join(root, windowsEntry)]
  const files = [path.join(root, windowsEntry), path.join(root, 'bin', windowsEntry)]
  if (id === 'codex') {
    const target = arch === 'arm64' ? 'aarch64' : 'x86_64'
    const modules = path.join(root, 'node_modules/@openai')
    for (const dir of [modules, path.join(modules, 'codex/node_modules/@openai')])
      files.push(path.join(dir, 'codex-win32-' + arch, 'vendor', target + '-pc-windows-msvc/codex/codex.exe'))
    files.push(path.join(root, 'resources/codex.exe'))
  }
  if (id === 'dsh') files.push(path.join(root, 'node_modules/@deepseek-ai/dsh/lib/bin.js'),
    path.join(root, 'resources/runtime/cli/bin/dsh.exe'))
  return files
}

export function windowsSelectedEntries(id: NativeDriver, file: string) {
  if (!localPath(file)) return []
  const name = path.basename(file).toLowerCase()
  if (name === products[id].app.toLowerCase() + '.exe' ||
      ['.cmd', '.bat'].some(ext => name === nativeProviders[id].command.toLowerCase() + ext))
    return windowsEntries(id, path.dirname(file))
  return name === products[id].windowsEntry ? [file] : []
}

export function commonRoots(id: NativeDriver, env: NodeJS.ProcessEnv) {
  const { app } = products[id]
  const roots = [env.LOCALAPPDATA, env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432]
    .filter((r): r is string => !!r && localPath(r))
    .flatMap(dir => [path.join(dir, 'Programs', app), path.join(dir, app)])
  if (env.APPDATA && localPath(env.APPDATA)) roots.push(path.join(env.APPDATA, 'npm'))
  return roots
}

export async function* windowsCandidates(id: NativeDriver, paths: string[], env = process.env, lookup = windowsRoots) {
  const roots = paths.filter(localPath)
  if (id !== 'workbuddy') for (const root of roots) yield path.join(root, products[id].windowsEntry)
  for (const root of roots) yield* windowsEntries(id, root)
  for (const root of await lookup(id, false)) yield* windowsEntries(id, root)
  for (const root of commonRoots(id, env)) yield* windowsEntries(id, root)
  for (const root of await lookup(id, true)) yield* windowsEntries(id, root)
}
