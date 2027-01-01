import type { HarnessUsage, UsageSnapshot } from '../shared/ui.js'

const expiry = 15 * 60_000
const retry = [15_000, 60_000, 180_000] as const

// 每条已验证的管理连接独占一份缓存。时钟由可见页面驱动，主进程不常驻轮询。
export class UsageCache {
  private last?: { usage: HarnessUsage; updatedAt: number }
  private nextAt = 0
  private failures = 0
  private pending = false
  private revision = 0
  private closed = false

  constructor(
    private interval: number,
    private load: () => Promise<HarnessUsage | undefined>,
    private changed: () => void,
  ) {}

  snapshot(): UsageSnapshot {
    const expires = this.last && this.last.updatedAt + expiry
    const expired = expires !== undefined && Date.now() >= expires
    return {
      ...this.last,
      expired,
      failed: this.failures > 0,
      refreshing: this.pending,
      nextAt: expires && !expired ? Math.min(this.nextAt, expires) : this.nextAt,
    }
  }

  read(force = false) {
    if (!this.closed && !this.pending && (force || Date.now() >= this.nextAt)) {
      this.pending = true
      void this.refresh(this.revision)
    }
    return this.snapshot()
  }

  private async refresh(revision: number) {
    const value = await this.load().catch(() => undefined)
    if (this.closed) return
    this.pending = false
    // 查询期间的主动推送优先，旧请求不能覆盖推送值或开启退避。
    if (revision === this.revision) {
      if (value) this.save(value)
      else {
        this.nextAt = Date.now() + (retry[this.failures] ?? 180_000)
        this.failures++
      }
    }
    this.changed()
  }

  private save(usage: HarnessUsage) {
    const updatedAt = Date.now()
    this.last = { usage, updatedAt }
    this.nextAt = updatedAt + this.interval
    this.failures = 0
    this.revision++
  }

  publish(usage: HarnessUsage) {
    if (this.closed) return
    // Codex 的窗口推送可能没有积分或重置券。只复用同一连接、当前刷新周期内的读数，
    // 且推送不能不断推迟下一次完整查询。
    const prior = this.last?.usage
    const due = this.nextAt
    if (usage.type === 'quota' && prior?.type === 'quota' && Date.now() < due &&
        ((usage.reset_credits === undefined && prior.reset_credits !== undefined) ||
         (usage.credits === undefined && prior.credits !== undefined))) {
      this.save({ ...prior, ...usage })
      this.nextAt = due
    } else this.save(usage)
    this.changed()
  }

  close() {
    this.closed = true
    this.last = undefined
  }
}
