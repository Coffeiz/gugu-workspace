type Row = Record<string, unknown>

// 仅处理协作协议的字段，保留历史正文、用户数据和厂商自定义字段。
export function agentFields(row: Row): Row {
  const { childId, agentId, updatedAt, messageId, timedOut, runId, finalMessage, reasonCode, reportRef, ...fields } = row
  if (typeof childId === 'string') {
    fields.target = 'child:' + childId
    fields.type = 'subagent'
  }
  if (agentId !== undefined) fields.agent_id = agentId
  if (updatedAt !== undefined) fields.updated_at = updatedAt
  if (messageId !== undefined) fields.message_id = messageId
  if (timedOut !== undefined) fields.timed_out = timedOut
  if (runId !== undefined) fields.run_id = runId
  if (finalMessage !== undefined) fields.final_message = finalMessage
  if (reasonCode !== undefined) fields.reason_code = reasonCode
  if (reportRef !== undefined) fields.report_ref = reportRef
  return fields
}

export function delegationReceipt(run: Row, input: unknown): Row {
  const args = input as Row | undefined
  const summary = typeof args?.task === 'string' ? args.task.trim().replace(/\s+/gu, ' ') : ''
  const chars = Array.from(summary)
  return {
    created: true, ...agentFields(run),
    ...(summary && { task: chars.length > 160 ? chars.slice(0, 159).join('') + '…' : summary }),
    background_report: args?.allowBackgroundReport === true,
  }
}

export function nextAgentAction(name: string, row: Row): string {
  const snapshot = row.snapshot as Row | undefined
  const status = snapshot?.status ?? row.status
  if (row.error || row.code === 'outcome_unknown' || row.state === 'unknown' || snapshot?.stale || status === 'unknown' || row.dispatch === 'unknown')
    return '先核对目标和原回执，结果未确认前不要重复提交。'
  if (row.state === 'already_terminal') return '目标此前已结束，核对原结果即可，无需再次取消。'
  if (row.state === 'removed') return '已撤回排队消息，无需再次取消。'
  if (row.state === 'aborted') return '等待已中止，用 agent_read 核对目标是否仍在运行。'
  if (row.dispatch === 'reported') return '已回报来源会话，无需等待或重复发送。'
  if (row.dispatch === 'queued') return '消息已排队，需要结果时用 target 和 delivery_id 调用 agent_wait。'
  if (row.timed_out || row.state === 'timed_out') return '等待超时不会取消任务。可继续其他工作，稍后用 agent_read 核对进展。'
  if (row.already_registered) return '该目标已在后台等待中，无需再等待或查看；请直接向用户汇报并结束本轮回复，完成或失败后会自动唤醒续跑。'
  if (row.state === 'registered') return '已登记后台等待：请现在向用户汇报当前进展并结束本轮回复，不要再次调用 agent_wait 或 agent_read 查看该目标；任务完成、失败或需要处理时会自动唤醒续跑。'
  if (row.state === 'interaction' || row.pending_interaction || status === 'waiting' || status === 'waiting_confirmation') {
    const pending = row.pending_interaction as Row | undefined
    if (pending?.can_respond === false) return '请主人在原会话处理请求，不要代答。'
    return '用 agent_read 核对待处理请求，仅在允许时用 agent_respond 转交，权限决定须主人确认。'
  }
  if (status === 'failed' || row.dispatch_error || status === 'partial' || row.created === false)
    return '核对失败原因及已成功的项目，不要重复创建或派发。'
  if (name === 'agent_list') return row.next_cursor ? '使用返回的 target 操作，更多结果用 next_cursor 翻页。' : '仅使用列表返回的 target，不要猜测目标。'
  if (name === 'agent_respond') return '核对请求状态，提交答复不代表执行完成。'
  if (name === 'agent_set') return '核对返回的设置和可修改范围，修改后留意生效时机。'
  if (name === 'agent_cancel') return status === 'cancelled' ? '任务已取消。' : '用 agent_read 核对最终状态，取消请求不代表已经停止。'
  if (name === 'agent_wait') {
    if (Array.isArray(row.finals)) return '核对 finals 中各子任务的结果，缺少详情时用 agent_read 查看。'
    if (row.state === 'ready') return '逐项核对 results 和 pending，仅汇总已完成的结果。'
    if (status === 'cancelled') return '任务已取消，无需继续等待。'
    if (status === 'completed') return '核对已回投的报告，缺少详情时用 agent_read 查看。'
    return '等待任务回报，无需轮询。'
  }
  if (name === 'agent_read') return row.next_cursor ? '需要更早的记录时将 next_cursor 传给 cursor。' : '根据已有记录核对结果，信息不足时再追问。'
  if (name === 'agent_send' && row.started && row.type === 'subagent')
    return '已在原子会话启动新执行。用本次 target 和 run_id 等待对应结果。'
  if (row.target === 'parent') return '已回报父会话，无需重复发送。'
  if (name === 'agent_create') {
    if (Array.isArray(row.items)) return '逐项核对创建及首发回执，勿整批重试。'
    if (row.type !== 'subagent') return row.first_dispatch ? '核对 first_dispatch，勿重复派发首条任务。' : '使用返回的 target 继续操作。'
    if (status === 'completed' || status === 'cancelled') return '用 agent_read 核对已有任务结果，勿重复创建。'
    if (row.background_report) return '任务已异步派发，可先完成其他工作，等待后台回报，无需轮询。'
    return '任务已异步派发，需要结果时用返回的 target 调用 agent_wait，无需重复创建。'
  }
  return '可继续其他工作，需要结果时用 agent_wait 等待，无需轮询或重复派发。'
}
