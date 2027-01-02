import { createHash } from 'node:crypto'
import { localSearchReceipts, type DesktopDeepResearchResult } from '@gugu/agent/search-contracts'
import type { ProviderTransport } from '@gugu/model-gateway/providers'
import { createEncryptedDesktopStore } from '../../auth/store.js'
import type { Encryption } from './credentials.js'

export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const failure = (error: string): DesktopDeepResearchResult => ({ kind: 'completed', successful: false, mutated: false, value: { error } })

export function createSearchExecution(directory: string, encryption: Encryption, name: 'image-search' | 'deep-research',
  transportFactory: () => ProviderTransport) {
  const journal = createEncryptedDesktopStore(directory, name + '-receipts.enc', encryption,
    value => localSearchReceipts.parse(value), { onUnreadable: 'throw' })
  let tail = Promise.resolve()
  function atomic<T>(task: () => Promise<T>) {
    const result = tail.then(task)
    tail = result.then(() => {}, () => {})
    return result
  }
  // 仅在认领和落盘期间串行。核对和并发重放都不能再次触发网络请求。
  return async function execute(input: { operation_id: string; reconcile_only?: true }, fingerprint: string,
    signal: AbortSignal, request: (transport: ProviderTransport) => Promise<DesktopDeepResearchResult>): Promise<DesktopDeepResearchResult> {
    const id = input.operation_id
    const previous = await atomic(async () => {
      signal.throwIfAborted()
      const rows = await journal.read() ?? {}
      const row = rows[id]
      if (row || input.reconcile_only) return row?.fingerprint === fingerprint ? row.outcome ?? { kind: 'unknown' as const } : { kind: 'unknown' as const }
      rows[id] = { fingerprint }
      await journal.write(rows)
      return null
    })
    if (previous) return previous.kind === 'completed' ? { ...previous, mutated: false } : previous
    async function send() {
      signal.throwIfAborted()
      const transport = transportFactory()
      try { return await request(transport) }
      finally { await transport.close?.() }
    }
    const outcome = await send().catch(() => ({ kind: 'unknown' as const }))
    await atomic(async () => {
      const rows = await journal.read() ?? {}
      rows[id] = { fingerprint, outcome }
      // 每项能力保留最近 32 份正文，旧指纹继续防重。
      for (const row of Object.values(rows).filter(row => row.outcome).slice(0, -32)) delete row.outcome
      await journal.write(rows)
    })
    signal.throwIfAborted()
    return outcome
  }
}
