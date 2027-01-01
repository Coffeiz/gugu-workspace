import { CoreError, type Fields } from '../contracts/index.js'

type Request = (method: string, params: Fields, signal?: AbortSignal) => Promise<unknown>

/** 每个桌面 Worker 只合并尚未返回的同源代理查询，不缓存系统代理决策。 */
export function shareDesktopProxyRequests(request: Request): Request {
  const pending = new Map<string, { controller: AbortController; result: Promise<unknown>; users: number }>()
  return (method, params, signal) => {
    const origin = params.origin
    if (method !== 'network.resolveProxy' || typeof origin !== 'string' || Object.keys(params).length !== 1)
      return request(method, params, signal)
    signal?.throwIfAborted()
    let entry = pending.get(origin)
    if (!entry) {
      const controller = new AbortController()
      const result = request(method, params, controller.signal).finally(() => {
        if (pending.get(origin)?.controller === controller) pending.delete(origin)
      })
      entry = { controller, result, users: 0 }
      pending.set(origin, entry)
    }
    const shared = entry
    shared.users++
    if (!signal) return shared.result
    return new Promise((resolve, reject) => {
      const cancel = () => {
        if (--shared.users === 0 && pending.get(origin) === shared) {
          pending.delete(origin)
          shared.controller.abort()
        }
        reject(new CoreError('cancelled', '操作已取消'))
      }
      signal.addEventListener('abort', cancel, { once: true })
      void shared.result.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
    })
  }
}
