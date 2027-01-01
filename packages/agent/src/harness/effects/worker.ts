import type { RunIdentity } from '../../models.js'

export type EffectKind = 'wake_final' | 'im_reflection'
export type EffectResult = 'accepted' | 'unknown' | 'rejected' | 'unavailable' | 'retry'
export interface EffectClaim {
  identity: RunIdentity
  event: EffectKind
  /** 只有将不可重试请求置为发送中后才能出站。 */
  beginSend(): Promise<boolean>
  finish(result: EffectResult): Promise<void>
}
export interface EffectQueue {
  claim(): Promise<{ work: EffectClaim } | { nextDue: number | null }>
}

/** 工作由持久化队列持有，内存只保留运行中的消费者、一次合并唤醒和一个重试计时器。 */
export function createCommittedWorker(queue: EffectQueue, run: (job: EffectClaim, signal: AbortSignal) => Promise<EffectResult>,
  diagnose: (reason: 'claim' | 'process' | 'receipt') => void, concurrency = 2) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError('任务并发数无效')
  const controller = new AbortController()
  const active = new Set<Promise<void>>()
  let draining: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let requested = false
  function report(reason: Parameters<typeof diagnose>[0]) {
    try { diagnose(reason) } catch { /* 诊断不可影响收据和认领。 */ }
  }
  function schedule(due: number | null) {
    if (controller.signal.aborted || due === null) return
    clearTimeout(timer)
    timer = setTimeout(wake, Math.max(10, Math.min(2_147_483_647, due - Date.now())))
    timer.unref?.()
  }
  async function process(job: EffectClaim) {
    let result: EffectResult
    try { result = await run(job, controller.signal) }
    catch {
      report('process')
      // 发送中的异常由队列收敛成未知，只允许明确未发送的任务退避。
      result = 'retry'
    }
    try { await job.finish(result) }
    catch { report('receipt') }
  }
  async function drain() {
    while (!controller.signal.aborted && active.size < concurrency) {
      const claim = await queue.claim()
      if (!('work' in claim)) {
        schedule(claim.nextDue)
        return
      }
      const task = process(claim.work).finally(() => {
        active.delete(task)
        wake()
      })
      active.add(task)
    }
  }
  function wake() {
    if (controller.signal.aborted) return
    if (draining) { requested = true; return }
    clearTimeout(timer)
    // 延后到本轮提交与发布结束。运行关闭时会等待计时器之外的全部已认领工作。
    draining = Promise.resolve().then(drain).catch(() => {
      report('claim')
      schedule(Date.now() + 1000)
    }).finally(() => {
      draining = undefined
      if (requested) { requested = false; wake() }
    })
  }
  return {
    wake,
    busy: () => Boolean(draining || active.size),
    async close() {
      controller.abort()
      clearTimeout(timer)
      await draining
      await Promise.allSettled(active)
    },
  }
}
