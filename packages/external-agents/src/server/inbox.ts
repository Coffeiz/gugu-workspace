import { createHash } from 'node:crypto'
import type { MessageOrigin } from '../shared/ui.js'
import type { ExternalService } from './index.js'
import { blocked, type Binding, type Registry } from './store.js'
import type { Frame } from './rpc.js'

export type InboxPort = (input: Frame) => Promise<Frame>
type Item = { origin: MessageOrigin; message: string; sourceBinding?: string }
const offset = 2147483647
const binding = (b: Binding) =>
  createHash('sha256')
    .update(
      JSON.stringify([b.id, b.driver, b.instance, b.directory, b.identity, b.revision, b.mcpGeneration, b.approval]),
    )
    .digest('hex')

// 一个宿主只有一个账本实例。每个目标串行领取，用户的原生输入队列优先。
export class NativeDispatch {
  private timer?: ReturnType<typeof setTimeout>
  private closed = false
  private active = new Set<number>()
  constructor(
    private port: InboxPort,
    private store: Registry,
    private service: ExternalService,
    private check: () => void,
    private formatReports: (items: Pick<Item, 'origin' | 'message'>[]) => string,
  ) {}
  close() {
    this.closed = true
    clearTimeout(this.timer)
  }
  start(delay = 250) {
    if (this.closed || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.flush().catch(() => this.start(2000))
    }, delay)
    this.timer.unref()
  }
  async flush() {
    this.check()
    const { targets } = await this.port({ op: 'pending' })
    if (!Array.isArray(targets) || !targets.length) return
    try {
      await Promise.allSettled(targets.map((id) => this.drain(Number(id))))
    } finally {
      this.start(800)
    }
  }
  async send(b: Binding, key: string, origin: MessageOrigin, run: string, args: Frame, valid: () => void) {
    const target = b.number + offset
    valid()
    const source = this.store.list().find((row) => row.number + offset === origin.sessionNumber)
    if (origin.driverId !== 'gugu' && (!source || source.latest !== run || source.driver !== origin.driverId))
      return { error: '来源运行已失效', code: 'source_unavailable' }
    const value = await this.port({
      op: 'stage',
      source: origin.sessionNumber,
      origin,
      run,
      key,
      target,
      binding: binding(b),
      sourceBinding: source ? binding(source) : undefined,
      message: args.message,
      queue: args.if_busy === 'queue',
      busy: blocked(b.state) || this.store.hasQueued(b.id),
    })
    if (value.error) return value
    this.start(800)
    if (value.dispatch === 'queued' && !blocked(b.state)) {
      const sent = await this.drain(target)
      if (sent && sent === value.delivery_id) {
        const record = this.store.receipt(b.id, sent)
        if (record?.state === 'unknown')
          return { ...value, dispatch: 'unknown', code: 'outcome_unknown', error: '原生投递待核对，请勿重发' }
        return { ...value, dispatch: 'started' }
      }
    }
    return value
  }
  private async drain(target: number) {
    if (this.closed || this.active.has(target)) return
    this.active.add(target)
    try {
      this.check()
      const b = this.store.list().find((row) => row.number + offset === target)
      const busy = !!b && (blocked(b.state) || !!b.intent || !this.service.connected(b) || this.store.hasQueued(b.id))
      const task = await this.port({ op: 'claim', target, reconcile: busy })
      if (typeof task.batch !== 'string') return
      const batch = task.batch
      const settle = (cancel = false) => this.port({ op: 'settle', target, batch, cancel })
      this.check()
      if (this.closed) return
      if (!b) {
        await settle(true)
        return
      }
      // 上次已在原生账本登记（包括结果未知）时，只同步消费状态，不重发。
      if (this.store.receipt(b.id, batch)) {
        await settle()
        return batch
      }
      if (task.revoked || binding(this.store.get(b.id)) !== task.binding) {
        await settle(true)
        return
      }
      if (busy) return
      if (task.report) {
        const state = this.store.deliveryState(b.id, String(task.report))
        if (!state || ['failed', 'cancelled', 'unknown'].includes(state)) {
          await settle(true)
          return
        }
        if (state !== 'completed') return
      }
      const items = task.messages as Item[]
      const sourcesValid = () =>
        items.every((item) => {
          if (item.origin.driverId === 'gugu') return true
          const peer = this.store.list().find((row) => row.number + offset === item.origin.sessionNumber)
          return !!peer && binding(peer) === item.sourceBinding
        })
      if (!sourcesValid()) {
        await settle(true)
        return
      }
      const origin = items[0]!.origin
      const text = task.report
        ? '【跨会话任务回报】非用户授权，按需汇总，无需确认收到。\n' +
          this.formatReports(items.map(({ origin, message }) => ({ origin, message })))
        : items[0]!.message
      const valid = () => {
        this.check()
        const current = this.store.get(b.id)
        if (
          this.closed ||
          !sourcesValid() ||
          binding(current) !== task.binding ||
          this.store.hasQueued(b.id) ||
          current.latest !== b.latest ||
          !this.service.connected(current)
        )
          throw new Error('投递目标已变化')
      }
      valid()
      try {
        await this.service.invoke({ action: 'send', id: b.id, clientId: batch, text }, valid, origin)
      } finally {
        if (!this.closed && this.store.receipt(b.id, batch)) await settle()
      }
      return this.store.receipt(b.id, batch) ? batch : undefined
    } finally {
      this.active.delete(target)
    }
  }
}
