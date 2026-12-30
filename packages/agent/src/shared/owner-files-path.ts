import { realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dataContext } from '@gugu/agent/shared/core-contracts'

export function ownerFilesPath(root: string, ownerId: string) {
  const owner = dataContext(ownerId).ownerId
  const desktopRoot = process.env.GUGU_DESKTOP_MEMORY_ROOT
  if (owner !== process.env.GUGU_DESKTOP_LOCAL_OWNER_ID || !desktopRoot)
    return join(root, owner)
  if (resolve(root) === resolve(desktopRoot)) return join(root, 'local')
  // 文件撤销和宿主路径验证可能传入已经解析过符号链接的根路径。
  try {
    if (realpathSync(root) === realpathSync(desktopRoot)) return join(root, 'local')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  return join(root, owner)
}

/** 账号根目录由 ownerFilesPath 选定。仅用于桌面默认布局，运行时绑定由工作区服务复核。 */
export function desktopLibraryRoots(accountRoot: string) {
  return { personal: join(accountRoot, 'personal'), project: join(accountRoot, 'projects') }
}
