import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ApprovalMode } from '../../shared/ir.js'
import { normalizeApprovalMode, type NativeDriver } from '../../shared/ui.js'

const hash = (parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
export const profileInstance = (id: NativeDriver, identity: string, profile: string) =>
  hash(['profile-v1', id, identity, profile])
export const legacyInstance = (id: NativeDriver, binary: string, identity: string) =>
  hash([id, binary, identity])
type RecordState = {
  enabled?: boolean
  showUsage?: boolean
  lastApproval?: ApprovalMode
  signedOut?: boolean
  instance?: string
  preferred?: string
  last?: string
  aliases: Record<string, string>
}

// 只保存本机偏好、定位信息和身份摘要，不存登录数据。每个咕咕账号、每种驱动独立。
export class DiscoveryCache {
  private records = new Map<NativeDriver, RecordState>()
  constructor(private root?: string, private bound: (id: NativeDriver, instance: string) => boolean = () => false) {}

  read(id: NativeDriver): RecordState {
    const saved = this.records.get(id)
    if (saved) return saved
    let state: RecordState = { aliases: {} }
    if (this.root) {
      try {
        const data = JSON.parse(readFileSync(join(this.root, id + '.json'), 'utf8'))
        if (!data?.aliases || typeof data.aliases !== 'object' || Array.isArray(data.aliases) ||
            Object.entries(data.aliases).some(([key, value]) => !/^[a-f0-9]{64}$/.test(key) || typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) ||
            [data.enabled, data.showUsage, data.signedOut].some(v => v !== undefined && typeof v !== 'boolean') ||
            [data.last, data.preferred, data.instance].some(p => p !== undefined && typeof p !== 'string')) throw new Error('客户端定位记录无效')
        if (data.lastApproval === 'auto') data.lastApproval = normalizeApprovalMode(id, 'auto')
        else if (data.lastApproval !== 'smart' && data.lastApproval !== 'full' && data.lastApproval !== 'confirm') delete data.lastApproval
        state = data
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      }
    }
    this.records.set(id, state)
    return state
  }

  save(id: NativeDriver, patch: Partial<RecordState>) {
    const next = { ...this.read(id), ...patch }
    if (this.root) {
      mkdirSync(this.root, { recursive: true, mode: 0o700 })
      const path = join(this.root, id + '.json')
      const temp = path + '.' + randomUUID()
      try {
        writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
        renameSync(temp, path)
      } finally { rmSync(temp, { force: true }) }
    }
    this.records.set(id, next)
  }

  instance(id: NativeDriver, binary: string, identity: string, profile: string) {
    const stable = profileInstance(id, identity, profile)
    const { aliases } = this.read(id)
    if (aliases[stable]) return aliases[stable]
    // 仅承接旧算法精确命中的绑定。一个旧实例不能由另一个账号或配置目录再次认领。
    const old = legacyInstance(id, binary, identity)
    if (this.bound(id, old) && !Object.values(aliases).includes(old)) {
      this.save(id, { aliases: { ...aliases, [stable]: old } })
      return old
    }
    return stable
  }
}
