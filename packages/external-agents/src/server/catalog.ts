import type { NativeDriver } from '../shared/ui.js'
import type { Binding } from './store.js'
import { object, str, type Frame } from './rpc.js'

export type Presence = 'exists' | 'archived' | 'missing' | 'unknown'
export const validNativeId = (id: string) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)

// 只投影已绑定的 ID。标题、预览、目录和其他会话不进入咕咕的目录或日志。
export async function codexCatalog(ids: ReadonlySet<string>, page: (archived: boolean, cursor?: string) => Promise<Frame>) {
  const result = new Map<string, Presence>()
  for (const archived of [false, true]) {
    let cursor: string | undefined
    const seen = new Set<string>()
    do {
      const response = await page(archived, cursor)
      if (!Array.isArray(response.data)) throw new Error('原生目录不可用')
      for (const row of response.data) {
        const id = str(object(row).id)
        if (!validNativeId(id)) throw new Error('原生目录无效')
        if (ids.has(id) && !result.has(id)) result.set(id, archived ? 'archived' : 'exists')
      }
      if (result.size === ids.size || response.nextCursor == null) break
      cursor = str(response.nextCursor)
      if (!cursor || seen.has(cursor) || seen.size >= 100) throw new Error('原生目录分页异常')
      seen.add(cursor)
    } while (cursor)
    if (result.size === ids.size) break
  }
  return result
}

// 列表遗漏不是删除证据。核对失败时沿用已有可见性，不覆盖其他客户端的结果。
export class SessionCatalog {
  private archived = new Set<string>()
  private pending = new Map<NativeDriver, Promise<void>>()
  private checked = new Map<NativeDriver, number>()
  visible(b: Binding) {
    return !this.archived.has(b.id)
  }
  setArchived(id: string, archived: boolean) {
    if (archived === this.archived.has(id)) return false
    if (archived) this.archived.add(id)
    else this.archived.delete(id)
    return true
  }
  sync(driver: NativeDriver, force: boolean, scan: () => Promise<void>) {
    const pending = this.pending.get(driver)
    if (pending) return pending
    const last = this.checked.get(driver)
    if (!force && last !== undefined && Date.now() - last < 60000) return Promise.resolve()
    const task = scan().then(() => { this.checked.set(driver, Date.now()) })
      .finally(() => this.pending.delete(driver))
    this.pending.set(driver, task)
    return task
  }
}
