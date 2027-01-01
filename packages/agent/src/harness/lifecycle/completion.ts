import type { RunCheckpoint, RunEvent } from '../../models.js'
import type { CommitReceipt, RunCompletion, RunOrigin } from '../contracts.js'
import type { CommitPlan } from '../persistence/contracts.js'

type Outcome = NonNullable<CommitPlan<unknown>['history']>['outcome']

/** 仅终态有完成事实。老事件缺失成功凭据时仍可恢复内容，但不能发出成功提醒。 */
export function resolveCompletion(
  event: Pick<RunEvent, 'type' | 'payload' | 'identity'>,
  outcome?: Outcome, origin: RunOrigin = 'unknown', durationMs = 0,
): RunCompletion | null {
  const { status, text, providerRounds, backgroundWait } = event.payload
  if (event.type !== 'final' || (status !== 'completed' && status !== 'failed' && status !== 'cancelled' && status !== 'unknown')) return null
  const visible = status === 'completed' && outcome === 'success' && typeof text === 'string' && !!text.trim()
  return {
    identity: event.identity, status, origin, backgroundWait: backgroundWait === true,
    reply: visible ? 'visible' : outcome === 'silent' ? 'silent' : 'none',
    providerRounds: Array.isArray(providerRounds) ? providerRounds.length : 0,
    durationMs: Math.max(0, durationMs),
  }
}

/** 两端事务成功返回后才生成回执，重放和失败的提交不产生回执。 */
export function commitReceipt(
  checkpoint: Pick<RunCheckpoint<unknown>, 'version' | 'status'>,
  event: RunEvent, outcome: Outcome | undefined, origin: RunOrigin | undefined, start: number, committedAt: number,
): CommitReceipt | null {
  const completion = resolveCompletion(event, outcome, origin, committedAt - start)
  return completion && completion.status === checkpoint.status
    ? { completion, eventId: event.id, version: checkpoint.version, committedAt } : null
}
