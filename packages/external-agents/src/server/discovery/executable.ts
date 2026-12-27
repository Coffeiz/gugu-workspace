import { access, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, sep } from 'node:path'
import { nativeProviders, type NativeDriver } from '../../shared/ui.js'
import { localPath, windowsSelectedEntries, windowsCandidates } from './windows.js'
import { macApps, macEntry, matchesBundle } from './macos.js'
import { linuxBins } from './linux.js'
import { products } from './types.js'

const win = process.platform === 'win32'
const mac = process.platform === 'darwin'

export function nodeEntry(id: NativeDriver, file: string) {
  return id === 'dsh' && /[\\/]@deepseek-ai[\\/]dsh[\\/]lib[\\/]bin\.js$/i.test(file)
}

// Electron 会把 app.asar 的 stat 作为虚拟目录返回，从父目录检查实际归档文件。
async function hasArchive(resources: string) {
  const files = await readdir(resources, { withFileTypes: true }).catch(() => [])
  return files.some(file => file.name === 'app.asar' && (file.isFile() || file.isSymbolicLink()))
}

export async function checkEntry(id: NativeDriver, file: string) {
  if (!isAbsolute(file) || (win && !localPath(file))) return
  const name = nativeProviders[id].command
  const cli = win ? basename(file).toLowerCase() === products[id].windowsEntry : basename(file) === name
  if (id === 'workbuddy') {
    if (!file.endsWith(join('app.asar.unpacked', 'cli', 'bin', 'codebuddy'))) return
  } else if (!cli && !nodeEntry(id, file)) return
  try {
    const actual = await realpath(file)
    if ((win && !localPath(actual)) || !(await stat(actual)).isFile()) return
    if (id === 'workbuddy') {
      const resources = dirname(dirname(dirname(dirname(file))))
      if (basename(resources).toLowerCase() !== 'resources' ||
          !(await hasArchive(resources)) ||
          (win && !(await stat(join(dirname(resources), 'WorkBuddy.exe'))).isFile())) return
    } else await access(actual, nodeEntry(id, file) ? 4 : 1)
    const app = file.split('.app' + sep)[0]
    if (mac && id === 'workbuddy' && app === file) return
    if (win && id === 'codex' && await hasArchive(join(dirname(actual), 'resources'))) return
    if (mac && app && app !== file && !(await matchesBundle(id, app + '.app'))) return
    return actual
  } catch { return }
}

export function selectedEntries(id: NativeDriver, file: string) {
  if (!isAbsolute(file)) return []
  if (mac && file.endsWith('.app')) return [macEntry(id, file)]
  if (!win) return [file]
  return windowsSelectedEntries(id, file)
}

export async function* candidates(id: NativeDriver) {
  const home = homedir()
  const paths = [join(home, '.local', 'bin'), ...(process.env.PATH ?? '').split(delimiter).map(p => p.replace(/^"(.+)"$/, '$1'))]
  if (id === 'codex') paths.push(join(process.env.CODEX_HOME || join(home, '.codex'), 'packages/standalone/current/bin'))
  if (win) {
    yield* windowsCandidates(id, paths)
    return
  }
  if (id !== 'workbuddy') {
    paths.push(...(mac ? ['/opt/homebrew/bin', '/usr/local/bin'] : linuxBins(id, home)))
    for (const dir of paths.filter(isAbsolute)) yield join(dir, nativeProviders[id].command)
  }
  if (!mac) return
  for (const app of await macApps(id, false)) yield macEntry(id, app)
  for (const root of ['/Applications', join(home, 'Applications')]) yield macEntry(id, join(root, products[id].app + '.app'))
  for (const app of await macApps(id, true)) yield macEntry(id, app)
}
