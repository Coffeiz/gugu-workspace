import { realpath, stat } from 'node:fs/promises'
import { LoginRequired } from '../../codex-home.js'

// ACP 本地配置目录身份。设备号不参与计算，系统升级或挂载变化不会改变实例。
export async function readLocalProfileIdentity(root: string) {
  const info = await stat(root, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new LoginRequired()
    throw error
  })
  if (!info.isDirectory()) throw new LoginRequired()
  return JSON.stringify(['local-v2', await realpath(root), String(info.ino), String(info.birthtimeNs)])
}

// 旧版身份包含设备号，用于在系统升级后精确核对仍指向同一配置目录的历史绑定。
export function legacyProfileIdentities(identity: string, devices: readonly string[]) {
  let parsed: unknown
  try { parsed = JSON.parse(identity) } catch { return [] }
  if (!Array.isArray(parsed) || parsed.length !== 4 || parsed[0] !== 'local-v2' ||
      typeof parsed[1] !== 'string' || typeof parsed[2] !== 'string' || typeof parsed[3] !== 'string') return []
  const [, path, ino, birthtime] = parsed
  return [...new Set(devices)].map(device => JSON.stringify([path, device, ino, birthtime]))
}
