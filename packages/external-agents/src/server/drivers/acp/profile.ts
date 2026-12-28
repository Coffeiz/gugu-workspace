import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyPlugin } from './dsh/plugin.js'
import { activation } from './activation.js'
import type { Registry } from '../../store.js'
import { migrateBindings } from './migration.js'

export class AcpProfiles {
  readonly agy: string
  readonly sessions: string
  readonly login: ReturnType<typeof activation>
  constructor(root = join(homedir(), '.gugu'), private store?: Registry) {
    this.agy = join(root, 'antigravity')
    this.sessions = join(root, 'dsh', 'sessions')
    this.login = activation(this.agy)
  }

  async environment() {
    await mkdir(this.agy, { recursive: true, mode: 0o700 })
    // conversations 使用系统 Home，登录还要单独禁用系统钥匙串。
    return {
      HOME: this.agy, USERPROFILE: this.agy, GEMINI_HOME: join(this.agy, '.gemini'),
      AGY_ACP_FORCE_FILE_STORAGE: '1', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
      AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    }
  }

  // 原生 ACP 与临时插件共用最后一层覆盖。初始化后 CLI 已经读取配置。
  async withStorage<T>(args: string[], launch: (args: string[]) => Promise<T>) {
    await mkdir(this.sessions, { recursive: true, mode: 0o700 })
    const dir = await mkdtemp(join(tmpdir(), 'gugu-dsh-'))
    try {
      const patch = join(dir, 'storage.yml')
      const receipt = join(dir, 'verified')
      const root = this.sessions
      const name = await copyPlugin(dir, 'storage')
      await writeFile(patch, JSON.stringify([
        { id: 'session-persistence-jsonl', config: { root } },
        { insert: [{ id: 'gugu-storage', name, config: { root, receipt } }] },
      ]), { mode: 0o600 })
      const result = await launch([...args, '--patch', patch])
      if (await readFile(receipt, 'utf8') !== 'ready') throw new Error('无法验证会话存储')
      return result
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  async migrate(driver: 'antigravity' | 'dsh', legacy: string, instance: string) {
    if (this.store?.hasInstance(driver, legacy))
      await migrateBindings(this.store, driver, legacy, instance, this)
  }
}
