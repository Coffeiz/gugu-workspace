import type { Pool } from 'pg'
import { createPostgresSubagentRetention } from '@gugu/agent-store/subagent/ports'
import { cleanupExpiredAgentRuns } from '@gugu/agent-store/run/postgres/retention'

/** 首轮及后续均等待间隔；停止时等待在途清理结束。 */
export function startAgentRunRetentionWorker(options: {
  pool: Pool
  intervalMs?: number
  retentionMs?: number
  now?: () => Date
  sweepHistory?(shouldStop: () => boolean): Promise<void>
  onError(): void
}): { stop(): Promise<void> } {
  const interval = options.intervalMs ?? 3_600_000
  if (!Number.isSafeInteger(interval) || interval < 1) throw new RangeError('清理间隔无效')
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let wake: (() => void) | undefined
  const wait = () => new Promise<void>(resolve => {
    wake = resolve
    timer = setTimeout(resolve, interval)
    timer.unref()
  })
  const cleanupSubagents = createPostgresSubagentRetention(options.pool)
  const running = (async () => {
    while (!stopped) {
      await wait()
      if (stopped) break
      try {
        await cleanupSubagents()
        await cleanupExpiredAgentRuns(options.pool, options.now?.() ?? new Date(), options.retentionMs)
        await options.sweepHistory?.(() => stopped)
      } catch {
        try { options.onError() } catch { /* 诊断失败不能终止后续清理 */ }
      }
    }
  })()
  return {
    async stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      wake?.()
      await running
    },
  }
}
