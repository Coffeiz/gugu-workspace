import { onScopeDispose, watch } from 'vue'
import { accountBoundaryEpoch } from '@/utils/accountBoundary'

/** 每个聊天视图独立持有快照。读取提升最近使用顺序，只有写入会更新有效期。 */
export function useSessionSnapshots<Key extends string | number, Snapshot>(limit: number, ttlMs = Infinity) {
  const entries = new Map<Key, { value: Snapshot; savedAt: number }>()
  const clear = () => entries.clear()
  watch(accountBoundaryEpoch, clear, { flush: 'sync' })
  onScopeDispose(clear)

  return {
    get(key: Key) {
      const entry = entries.get(key)
      if (!entry) return
      entries.delete(key)
      if (Date.now() - entry.savedAt > ttlMs) return
      entries.set(key, entry)
      return entry.value
    },
    set(key: Key, value: Snapshot) {
      entries.delete(key)
      entries.set(key, { value, savedAt: Date.now() })
      if (entries.size > limit) {
        const oldest = entries.keys().next()
        if (!oldest.done) entries.delete(oldest.value)
      }
    },
    delete(key: Key) { entries.delete(key) },
  }
}
