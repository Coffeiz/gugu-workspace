import type { RunIdentity } from '../../models.js'
import type { SubagentDialect } from './common.js'

/** 桌面唤醒回复用的原入站事件。 */
export type DesktopImWakeEvent = { platform: string; connectionId: string; eventKey: string; sealedEvent: string }

/** 可加入外层事务：tx 由调用方持有，实现不得自行开启事务。 */
export interface SubagentWakeAnchorTransactionalPort<TTx = unknown> {
  writeBackgroundWakeAnchor(tx: TTx, identity: RunIdentity, sequence: number, now: string, backend: SubagentDialect, reportRun?: string): Promise<number | null>
}

/** 唤醒锚点读取端口。 */
export interface SubagentWakeAnchorReadPort<TDb = unknown> {
  readDesktopImDelivery(db: TDb, ownerId: string, sessionId: number, runId: string, finalText?: string): Promise<{ kind: 'wake'; event: DesktopImWakeEvent } | null>
  originalDesktopImEvent(db: TDb, owner: string, sessionId: number, runId: string, binding: { platform: string; connection_id: string }): Promise<DesktopImWakeEvent | null>
}

/** 唤醒锚点状态访问端口。 */
export interface SubagentWakeAnchorPort<TTx = unknown, TDb = unknown>
  extends SubagentWakeAnchorTransactionalPort<TTx>, SubagentWakeAnchorReadPort<TDb> {
  readonly backgroundWaitAnchorKind: string
}
