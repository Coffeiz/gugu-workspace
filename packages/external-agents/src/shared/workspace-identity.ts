export type WorkspaceStat = { ino: bigint; birthtimeNs: bigint }

function parseWorkspaceIdentity(identity: string) {
  const next = /^fs-v2:(\d+):(\d+)$/.exec(identity)
  if (next) return { ino: next[1]!, birthtime: next[2]! }
  const legacy = /^(\d+)\.(\d+)$/.exec(identity)
  return legacy ? { ino: legacy[2]!, birthtime: undefined } : null
}

// 设备号会在系统升级或挂载变化后改变，只记录目录自身的 inode 和创建时间。
export function workspaceIdentity(info: WorkspaceStat) {
  return `fs-v2:${info.ino}:${info.birthtimeNs}`
}

// 旧版工作区身份包含设备号。核对同一路径的 inode 后继续承认旧绑定，
// 新身份带创建时间，避免 inode 复用被误认为原目录。
export function sameWorkspaceIdentity(stored: string, current: string) {
  if (stored === current) return true
  const left = parseWorkspaceIdentity(stored)
  const right = parseWorkspaceIdentity(current)
  if (!left || !right || left.ino !== right.ino) return false
  return !left.birthtime || !right.birthtime || left.birthtime === right.birthtime
}
