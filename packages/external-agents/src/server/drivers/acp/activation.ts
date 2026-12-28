import { join } from 'node:path'
import { mkdir, stat, rmdir } from 'node:fs/promises'

// 空目录仅记录主动登录成功，不存账号或凭据。每次恢复都必须通过原生身份校验。
export function activation(root: string) {
  const marker = join(root, 'activated')
  return {
    async ready() {
      return (await stat(marker).catch(() => null))?.isDirectory() === true
    },
    async remember(enabled: boolean) {
      if (enabled) await mkdir(marker, { recursive: true, mode: 0o700 })
      else await rmdir(marker).catch(error => { if (error.code !== 'ENOENT') throw error })
    },
  }
}
