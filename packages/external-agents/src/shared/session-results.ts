export function dispatchReceipt(id: number, receipt: { message_id: number; run_id?: string } | undefined,
  dispatch: 'replayed' | 'started') {
  if (!receipt) return { target_session_id: id, status: 'unknown', error: '未能核对投递结果，请先检查目标会话' }
  return { target_session_id: id, dispatch, message_id: receipt.message_id, run_id: receipt.run_id }
}

export function preferenceReceipt(id: number, platform: string, current: { model_id?: string | null; reasoning_effort: string },
  changed: boolean) {
  return { session_id: id, platform, current, changed, effective_from: 'next_run', active_run_affected: false }
}
