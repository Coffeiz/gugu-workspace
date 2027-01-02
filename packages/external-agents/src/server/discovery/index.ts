import { createHash } from 'node:crypto'
import { AcpProfiles } from '../drivers/acp/profile.js'
import type { NativeDriver } from '../../shared/ui.js'
import { candidates, checkEntry, selectedEntries } from './executable.js'
import { DiscoveryCache } from './cache.js'

export class Missing extends Error {}

export class Discovery {
  constructor(readonly cache = new DiscoveryCache(), readonly profiles = new AcpProfiles()) {}
  private pending = new Map<NativeDriver, Promise<string>>()

  private resolved = new Map<NativeDriver, { entry: string; file: string }>()

  // 只有完整握手通过才能写入最近成功路径，保留用户选择的符号链接以跟随升级。
  connected(id: NativeDriver, file: string) {
    const choice = this.resolved.get(id)
    if (choice?.file === file && this.cache.read(id).last !== choice.entry)
      this.cache.save(id, { last: choice.entry })
  }

  async installations(id: NativeDriver) {
    const { preferred, last } = this.cache.read(id)
    const entries = new Map<string, { key: string; path: string; kind: 'desktop' | 'cli' }>()
    const add = async (entry: string) => {
      const file = await checkEntry(id, entry)
      if (!file || entries.has(file)) return
      entries.set(file, {
        key: createHash('sha256').update(entry).digest('hex'),
        path: entry,
        kind: /\.app[\\/]|[\\/]resources[\\/]/i.test(entry) ? 'desktop' : 'cli',
      })
    }
    if (preferred) await add(preferred)
    if (last) await add(last)
    for await (const entry of candidates(id)) await add(entry)
    const current = this.resolved.get(id)?.entry
    return {
      options: [...entries.values()],
      selected: [...entries.values()].find(option => option.path === preferred)?.key ?? '',
      current,
    }
  }

  async selectDetected(id: NativeDriver, key: string, validate: () => void) {
    if (key === '') {
      if (this.pending.has(id)) throw new Error('客户端正在探测')
      validate()
      this.cache.save(id, { preferred: undefined, last: undefined })
      this.resolved.delete(id)
      return
    }
    const choice = (await this.installations(id)).options.find(option => option.key === key)
    if (!choice) throw new Missing()
    await this.select(id, choice.path, validate)
    this.resolved.delete(id)
  }

  async select(id: NativeDriver, file: string, validate: () => void) {
    if (this.pending.has(id)) throw new Error('客户端正在探测')
    for (const entry of selectedEntries(id, file)) {
      if (await checkEntry(id, entry)) {
        validate()
        this.cache.save(id, { preferred: entry })
        return
      }
    }
    throw new Missing()
  }

  resolve(id: NativeDriver) {
    const pending = this.pending.get(id)
    if (pending) return pending
    const task = this.find(id).finally(() => this.pending.delete(id))
    this.pending.set(id, task)
    return task
  }

  private async find(id: NativeDriver) {
    const { preferred, last } = this.cache.read(id)
    const seen = new Set<string>()
    const check = async (entry: string) => {
      if (seen.has(entry)) return
      seen.add(entry)
      const file = await checkEntry(id, entry)
      if (file) this.resolved.set(id, { entry, file })
      return file
    }
    if (preferred) {
      const file = await check(preferred)
      if (file) return file
      this.cache.save(id, { preferred: undefined })
    }
    if (last) {
      const file = await check(last)
      if (file) return file
      this.cache.save(id, { last: undefined })
    }
    for await (const entry of candidates(id)) {
      const file = await check(entry)
      if (file) return file
    }
    throw new Missing()
  }
}
