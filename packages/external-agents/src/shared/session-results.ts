import type { ExternalDeliveryState } from './ui.js'

export function dispatchReceipt(id: number, receipt: { message_id: number; run_id?: string; delivery_id?: string; state?: ExternalDeliveryState; joined_run?: string | null } | undefined,
  dispatch: 'replayed' | 'started') {
  if (!receipt || receipt.state === 'unknown') {
    return { target_session_id: id, status: 'unknown', dispatch: 'unknown', delivery_id: receipt?.delivery_id ?? receipt?.run_id,
      code: 'outcome_unknown', error: '未能核对投递结果，请先检查目标会话' }
  }
  const original = receipt.joined_run ? 'joined' : 'started'
  return { target_session_id: id, dispatch: dispatch === 'replayed' ? dispatch : original,
    ...(dispatch === 'replayed' && { original_dispatch: original }), message_id: receipt.message_id,
    delivery_id: receipt.delivery_id ?? receipt.run_id, run_id: receipt.run_id }
}

export function preferenceReceipt(id: number, platform: string, current: { model_id?: string | null; reasoning_effort: string },
  changed: boolean) {
  return { session_id: id, platform, current, changed, effective_from: 'next_run', active_run_affected: false }
}
