import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyPlugin } from './dsh/plugin.js'
import { activation } from './activation.js'
import type { Registry } from '../../store.js'
import { migrateBindings } from './migration.js'
import { legacyInstance, profileInstance } from '../../discovery/cache.js'
import { acpInstance } from './instance.js'
import { legacyProfileIdentities } from './local-profile.js'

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

  // 系统升级会改变设备号。先按同一配置目录、inode 和创建时间核对旧身份，
  // 再把已确认属于当前配置目录的旧绑定迁到不带设备号的新实例。
  async reconcileLocalProfile(driver: 'dsh' | 'minimax', input: {
    identity: string
    profile: string
    binary: string
    instance: string
    knownLegacy?: readonly string[]
  }) {
    const store = this.store
    if (!store) return
    const legacyIdentities = legacyProfileIdentities(input.identity, store.legacyWorkspaceDevices())
    const knownLegacy = input.knownLegacy ?? []
    if (!legacyIdentities.length && !knownLegacy.length) return
    const stale = new Set<string>()
    for (const legacy of knownLegacy) {
      if (driver === 'dsh') {
        stale.add(acpInstance('dsh', legacy, this.sessions))
        if (store.hasInstance(driver, legacy))
          await migrateBindings(store, driver, legacy, input.instance, this)
      } else stale.add(legacy)
    }
    for (const identity of legacyIdentities) {
      const stable = profileInstance(driver, identity, input.profile)
      const old = legacyInstance(driver, input.binary, identity)
      if (driver === 'dsh') {
        stale.add(acpInstance('dsh', stable, this.sessions))
        stale.add(acpInstance('dsh', old, this.sessions))
        // 尚未迁移到账号独立目录的旧绑定继续走原有复制流程，复制失败时保留原绑定。
        for (const legacy of [stable, old]) {
          if (store.hasInstance(driver, legacy))
            await migrateBindings(store, driver, legacy, input.instance, this)
        }
      } else {
        stale.add(stable)
        stale.add(old)
      }
    }
    stale.delete(input.instance)
    const bound = [...stale].filter(candidate => store.hasInstance(driver, candidate))
    if (bound.length) store.moveInstances(driver, bound, input.instance)
  }
}
