/** 仅合并在途请求。写入期间开始的读取也不能留到写入完成后。 */
export function createInFlightReads() {
  const pending = new Map<string, Promise<unknown>>()
  function clear() { pending.clear() }
  return {
    clear,
    invalidate(keep: (key: string) => boolean) {
      for (const key of pending.keys()) if (!keep(key)) pending.delete(key)
    },
    async mutate<T>(send: () => Promise<T>): Promise<T> {
      clear()
      try { return await send() }
      finally { clear() }
    },
    async read<T>(key: string, send: () => Promise<T>): Promise<T> {
      const existing = pending.get(key)
      if (existing) return structuredClone(await existing as T)
      const request = send()
      pending.set(key, request)
      try { return structuredClone(await request) }
      finally {
        // 旧请求完成时，新一代请求可能已经占用了同一个键。
        if (pending.get(key) === request) pending.delete(key)
      }
    },
  }
}
