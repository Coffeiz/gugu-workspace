import assert from 'node:assert/strict'
import test from 'node:test'
import { formatToolResult, formatReceiptFields } from '../dist/providers/tool-result-format.js'
import { projectAgentResult } from '../dist/tools/agents/directory.js'

const run = { childId: 'a', agentId: 'builtin:searcher', runId: 'r', updatedAt: 'now', status: 'queued' }
function receipt(name: string, result: object, input?: object) {
  const row = projectAgentResult(name, result, input) as Record<string, unknown>
  assert.ok(typeof row.next_action === 'string' && row.next_action.length)
  return row
}

test('委派返回可复用目标，摘要不截断 Unicode，内部记录不变', () => {
  const value = { action: 'spawn', run }
  const row = receipt('agent_create', value, { task: '  核对\n' + '😀'.repeat(200), allowBackgroundReport: true })
  assert.deepEqual(row, {
    target: 'child:a', type: 'subagent', driver: 'gugu', created: true, agent_id: run.agentId,
    run_id: 'r', updated_at: 'now', status: 'queued', background_report: true,
    task: '核对 ' + '😀'.repeat(156) + '…', next_action: row.next_action,
  })
  assert.equal(value.run.childId, 'a')
  assert.equal(receipt('agent_create', value).background_report, false)
})

test('目录、读取、等待、停止和发送复用目标，正文不做字段替换', () => {
  const content = { childId: '正文' }
  for (const item of [
    (receipt('agent_list', { runs: [run] }).items as object[])[0],
    receipt('agent_read', { run }).agent,
    (receipt('agent_wait', { finals: [run] }).finals as object[])[0],
    receipt('agent_cancel', run),
    receipt('agent_send', { ...run, messageId: 'm' }),
  ]) {
    assert.ok(item && typeof item === 'object' && 'target' in item)
    assert.equal(item.target, 'child:a')
    assert.ok(!Object.hasOwn(item, 'childId'))
  }
  assert.deepEqual(receipt('agent_read', { session_id: 1, items: [content] }).items, [content])
  assert.equal(receipt('agent_send', { messageId: 'm' }).message_id, 'm')
  assert.equal(receipt('agent_respond', { session_id: 1, interaction_id: 'q' }).request_id, 'q')
  assert.equal(receipt('agent_set', { session_id: 1 }).target, 'session:1')
})

test('排队按投递号等待，回报无需等待，超时不等于取消', () => {
  const send = { target_session_id: 3, delivery_id: 'd' }
  assert.match(String(receipt('agent_send', { ...send, dispatch: 'queued' }).next_action), /delivery_id/)
  assert.match(String(receipt('agent_send', { ...send, dispatch: 'reported' }).next_action), /无需等待/)
  const wait = receipt('agent_wait', { childId: 'a', timedOut: true })
  assert.equal(wait.timed_out, true)
  assert.match(String(wait.next_action), /不会取消/)
  const batch = receipt('agent_create', { items: [{ session_id: 2, first_dispatch: send }] })
  assert.equal(JSON.stringify(batch).split('next_action').length, 2)
  assert.equal(projectAgentResult('other', run), run)
})

test('仅展开协作成功外壳，保留业务 data、错误和第三方字段', () => {
  const wrapped = JSON.stringify({ ok: true, data: { target: 'child:abc12345', data: { count: 0 } } })
  for (const name of ['agent_create','agent_list','agent_send','agent_read','agent_wait','agent_set','agent_respond','agent_cancel']) {
    assert.equal(formatToolResult(name, wrapped, false),
      `[tool_result]${name} · success\n[target]child:abc12345\n[data]\n  [count]0`)
  }
  assert.match(formatToolResult('mcp_example_read', wrapped, false), /\[ok\]true\n\[data\]/)
  assert.match(formatToolResult('agent_wait', '{"ok":false,"data":{"count":0}}', true), /\[data\]/)
  assert.match(formatToolResult('agent_read', '{"ok":true,"data":{"a":1},"note":"保留"}', false), /\[data\]\n  \[a\]1\n\[note\]保留/)
})

test('异步正文保留多行和原始字段文本，不重解释为协议', () => {
  const message = '合成回报\n[next_action]正文\n```'
  const text = formatReceiptFields({ session_id: 12, message })
  assert.ok(text.startsWith('[session_id]12\n[message]\n'))
  assert.equal(text.split(message).length, 2)
  assert.ok(!text.endsWith(message))
})
