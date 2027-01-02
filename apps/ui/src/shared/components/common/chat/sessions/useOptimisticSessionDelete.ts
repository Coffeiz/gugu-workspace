import type { Ref } from 'vue'

export interface OptimisticDeleteHandle<T> {
  readonly removed: T
  readonly index: number
  rollback(): void
  release(): void
}

/**
 * 统一的会话列表乐观删除状态机（供 GuguChat 与智能体页面共用）：
 * - pending / hidden 按可选账号 epoch 隔离，防止并发重复删除及刷新回闪；
 * - remove(id) 立刻从列表中移除并返回 rollback/release 句柄。
 */
export function useOptimisticSessionDelete<Id, T extends { readonly id: Id }>(
  sessions: Ref<T[]>,
  options: {
    getEpoch?: () => number
    isDisposed?: () => boolean
  } = {},
) {
  const getEpoch = options.getEpoch ?? (() => 0)
  const isDisposed = options.isDisposed ?? (() => false)
  const pending = new Map<Id, number>()
  const hidden = new Map<Id, number>()

  function isPending(id: Id, epoch = getEpoch()): boolean {
    return pending.get(id) === epoch
  }

  function begin(id: Id, epoch = getEpoch()): (() => void) | null {
    if (pending.get(id) === epoch) return null
    pending.set(id, epoch)
    return () => {
      if (pending.get(id) === epoch) pending.delete(id)
    }
  }

  function isHidden(id: Id, epoch = getEpoch()): boolean {
    return hidden.get(id) === epoch
  }

  function filterVisible(rows: readonly T[], epoch = getEpoch()): T[] {
    if (!hidden.size) return [...rows]
    return rows.filter(row => hidden.get(row.id) !== epoch)
  }

  function remove(id: Id, epoch = getEpoch()): OptimisticDeleteHandle<T> | null {
    const index = sessions.value.findIndex(item => item.id === id)
    if (index < 0) return null
    const removed = sessions.value[index]!
    hidden.set(id, epoch)
    sessions.value = sessions.value.filter(item => item.id !== id)

    const release = () => {
      if (hidden.get(id) === epoch) hidden.delete(id)
    }

    return {
      removed,
      index,
      rollback() {
        release()
        if (isDisposed() || epoch !== getEpoch()) return
        if (!sessions.value.some(item => item.id === id)) {
          const restored = [...sessions.value]
          restored.splice(Math.max(0, Math.min(index, restored.length)), 0, removed)
          sessions.value = restored
        }
      },
      release,
    }
  }

  return {
    isPending,
    begin,
    isHidden,
    filterVisible,
    remove,
  }
}
