import { throwIfCancelled } from './errors.js'
import type { JsonObject, ProviderConfig, ProviderPolicy } from './contracts.js'
import { clone, record } from './values.js'
import { ProviderError } from './errors.js'

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'cache_control').map(([key, item]) => [key, strip(item)]))
  return value
}
function volatile(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(volatile)
  if (!value || typeof value !== 'object') return false
  const node = record(value)
  if (node.type === 'image' && record(node.source).type === 'base64' && record(node.source).data) return true
  if (node.type === 'image_url' && String(record(node.image_url).url ?? node.image_url ?? '').startsWith('data:')) return true
  return Object.values(node).some(volatile)
}

/** Anthropic历史只在稳定prefix放锚点，不改变原wire的native块或边界。 */
export function prepareAnthropicCache(history: readonly JsonObject[], policy: ProviderPolicy, config: ProviderConfig, digest: (value: unknown) => string, stableCount: number, previous?: unknown, scopeDigest?: string, newRun = false, fixedPrefixCount = 0) {
  const messages = strip(clone(history)) as JsonObject[]
  const strategy = policy.singleHistoryCacheAnchor(config) ? 'single' : 'multi'
  const old = record(previous), limit = Math.max(0, Math.min(stableCount, messages.length))
  // MiniMax 的内联图片按实际上送字节参与前缀摘要。允许锚点跨过历史图片，
  // 但不把断点挂到本轮图片块上。图片被替换时，链式摘要会使后续旧锚点失效。
  let stable = limit
  if (policy.name === 'minimax') {
    while (stable > 0 && volatile(messages[stable - 1])) stable--
  } else {
    const firstVolatile = messages.slice(0, limit).findIndex(volatile)
    if (firstVolatile >= 0) stable = firstVolatile
  }
  const hashes = messages.slice(0, stable).map(item => digest(item))
  const compatible = old.provider === policy.name && old.api_format === 'anthropic' && old.model === config.model && old.strategy === strategy
  // 链式摘要绑定顺序和整个前缀，同时只遍历一次历史。
  const prefixDigests: string[] = []
  for (const hash of hashes) prefixDigests.push(digest([prefixDigests.at(-1) ?? '', hash]))
  let baseline = -1
  if (compatible) baseline = typeof old.baseline_prefix_digest === 'string'
    ? prefixDigests.indexOf(old.baseline_prefix_digest) : hashes.indexOf(String(old.baseline_digest ?? ''))
  // 固定前缀已经过协议投影比对。首轮把基线留在检索内容之前，后续沿用已验证的旧基线。
  if (baseline < 0 && Number.isSafeInteger(fixedPrefixCount) && fixedPrefixCount > 0 && fixedPrefixCount <= stable && !volatile(messages[fixedPrefixCount - 1]))
    baseline = fixedPrefixCount - 1
  if (baseline < 0) {
    baseline = stable - 1
    for (let index = stable - 2; index >= 0; index--) {
      const row = messages[index]!, content = row.content
      if (row.role !== 'user' || volatile(row) || Array.isArray(content) && content.length > 0 && content.every(block => record(block).type === 'tool_result')) continue
      baseline = index; break
    }
  }
  const carriedDigest = compatible ? newRun ? old.latest_prefix_digest : old.carried_prefix_digest : undefined
  const carried = typeof carriedDigest === 'string' ? prefixDigests.indexOf(carriedDigest) : -1
  const anchors = strategy === 'single' ? [stable - 1] : [baseline, carried, stable - 1]
  if (policy.capabilities(config).cache_mode === 'active') for (const index of new Set(anchors)) {
    const row = messages[index]
    if (!row || index >= stable) continue
    const content = typeof row.content === 'string' ? [{ type: 'text', text: row.content }] : clone(row.content)
    if (!Array.isArray(content) || !content.length) continue
    const last = content.at(-1)
    if (last && typeof last === 'object' && !Array.isArray(last)) content[content.length - 1] = { ...last, cache_control: { type: 'ephemeral' } }
    row.content = content
  }
  return { messages, anchor: { provider: policy.name, api_format: 'anthropic', model: config.model, strategy, baseline_digest: hashes[baseline] ?? digest([]),
    ...(scopeDigest ? { scope_digest: scopeDigest } : {}),
    ...(prefixDigests[baseline] ? { baseline_prefix_digest: prefixDigests[baseline] } : {}),
    ...(prefixDigests[stable - 1] ? { latest_prefix_digest: prefixDigests[stable - 1] } : {}),
    ...(carried >= 0 ? { carried_prefix_digest: prefixDigests[carried] } : {}) } }
}

/** 同prefix只协调顺序，不复用模型答案；跨进程租约由共享runtime实现注入。 */
export interface PrefixCoordinator { run<T>(key: string, signal: AbortSignal, operation: () => Promise<T>): Promise<T> }
export function providerCacheSupported(policy: ProviderPolicy, config: ProviderConfig): boolean {
  return policy.capabilities(config).cache_mode === 'active' || policy.explicitCache(config)
}
export class InProcessPrefixCoordinator implements PrefixCoordinator {
  readonly #tails = new Map<string, Promise<void>>()
  async run<T>(key: string, signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
    const previous = this.#tails.get(key) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const current = previous.then(() => gate)
    this.#tails.set(key, current)
    try {
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) { reject(new ProviderError('cancelled')); return }
        const cancel = () => { signal.removeEventListener('abort', cancel); reject(new ProviderError('cancelled')) }
        signal.addEventListener('abort', cancel, { once: true })
        void previous.then(() => { signal.removeEventListener('abort', cancel); resolve() })
      })
      throwIfCancelled(signal)
      return await operation()
    } finally {
      release()
      void current.then(() => { if (this.#tails.get(key) === current) this.#tails.delete(key) })
    }
  }
}

export function stableRequestFingerprint(request: JsonObject, rowsKey: string, stableCount: number, digest: (value: unknown) => string): string | null {
  const rows = request[rowsKey]
  if (!Array.isArray(rows) || stableCount <= 0) return null
  const { [rowsKey]: _rows, stream: _stream, ...base } = request
  return digest({ ...base, stable_rows_key: rowsKey, stable_rows: rows.slice(0, stableCount) })
}
