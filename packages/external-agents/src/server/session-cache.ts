import type { ExternalSessionDetail } from '../shared/ui.js'
import { IdleResources } from './idle-resources.js'
import { SESSION_IDLE_TTL_MS } from './session-pool.js'

type Preview = Pick<ExternalSessionDetail, 'messageCount' | 'lastPreview' | 'selectedModelId' | 'effort' | 'titleSync'>

// 逐条估算 UTF-8 序列化体积，避免在回收时再生成一份整段长历史。
function weight({ messages, ...metadata }: ExternalSessionDetail) {
  let bytes = Buffer.byteLength(JSON.stringify(metadata)) + 14
  for (const message of messages) bytes += Buffer.byteLength(JSON.stringify(message)) + 1
  return bytes
}

/** 仅真实使用完成时更新顺序。目录读取、后台通知和统计均不触碰期限。 */
export class SessionCache extends Map<string, ExternalSessionDetail> {
  private readonly previews = new Map<string, Preview>()
  private readonly unreplayable = new Set<string>()
  private readonly idle = new IdleResources<string, string>(12, SESSION_IDLE_TTL_MS, key => {
    const detail = this.get(key)
    if (!detail || !this.canRelease(key, detail)) return
    this.previews.set(key, {
      messageCount: detail.messages.length, lastPreview: detail.messages.at(-1)?.text.slice(0, 80) ?? '',
      selectedModelId: detail.selectedModelId, effort: detail.effort, titleSync: detail.titleSync,
    })
    super.delete(key)
  }, undefined, undefined, 64 * 1024 * 1024)

  constructor(private busy: (key: string) => boolean) { super() }

  private canRelease(key: string, detail: ExternalSessionDetail) {
    return !this.busy(key) && !this.unreplayable.has(key) && !detail.draftSession &&
      !detail.pendingInteraction && detail.state !== 'unknown' && !detail.lastError
  }

  setReplayable(key: string, enabled: boolean) {
    if (enabled) this.unreplayable.delete(key)
    else this.unreplayable.add(key)
  }

  acquire(key: string) { this.idle.take(key) }
  preview(key: string) { return this.previews.get(key) }
  sweep() { this.idle.sweep() }
  trim() { this.idle.clear() }

  park(key: string, critical: boolean) {
    const detail = this.get(key)
    if (!detail || !this.canRelease(key, detail)) return
    this.acquire(key)
    this.idle.park(key, key, weight(detail))
    if (critical) this.idle.discard(key)
  }

  override delete(key: string) {
    this.acquire(key)
    this.previews.delete(key)
    this.unreplayable.delete(key)
    return super.delete(key)
  }

  override clear() {
    super.clear()
    this.idle.clear()
    this.previews.clear()
    this.unreplayable.clear()
  }
}
