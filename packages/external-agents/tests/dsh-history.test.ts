import { expect, it, vi } from 'vitest'
import { dshHistoryTool, mergeTool, toolUpdate } from '../src/server/drivers/tools.js'
import { readHistory } from '../src/server/drivers/acp/dsh/history.js'

const target = { sessionId: 'test-session', workspace: process.cwd() }
const session = { id: target.sessionId, cwd: target.workspace }
const content = [{ type: 'text', text: '检查项目' }]
const events = [
  { type: 'user/message', data: { source: { kind: 'runtime-context' }, content } },
  { type: 'user/message', data: { source: { kind: 'user' }, content } },
  { type: 'assistant/message', data: { message: { content: [{ type: 'reasoning', text: '内部推理' }] } } },
  { type: 'tool/call', data: { callId: 'a', name: 'list_projects', arguments: '{}' } },
  { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'a' }, isError: true, content } } },
  { type: 'assistant/message', data: { message: { content: [{ type: 'reasoning', text: '内部推理' },
    { type: 'text', text: '查询失败' }] } } },
].map((event, seq) => ({ ...event, seq, time: 1700000000000 + seq }))

it('恢复原生消息顺序，排除注入和推理，按调用 ID 合并结果，重读不累加', async () => {
  const close = vi.fn(async () => {})
  const query = { async open(id: string, mode: string) {
    expect(id).toBe(session.id)
    expect(mode).toBe('read')
    return { header: session, read: async (offset: number) => ({ events: events.slice(offset) }), close }
  } }
  const items = await readHistory(query, target)
  expect(items).toMatchObject([
    { role: 'user', content, createdAt: new Date(events[1]!.time).toISOString() },
    { role: 'tool', tools: [{ title: 'list_projects', toolName: 'list_projects', status: 'failed', summary: '检查项目' }] },
    { role: 'assistant', content: [{ type: 'text', text: '查询失败' }] },
  ])
  expect(await readHistory(query, target)).toEqual(items)
  expect(close).toHaveBeenCalledTimes(2)
})

it('拒绝其他会话或工作区返回的历史', async () => {
  const read = vi.fn(async () => ({ events }))
  const close = vi.fn(async () => {})
  const query = { open: async () => ({ header: session, read, close }) }
  await expect(readHistory(query, { ...target, sessionId: 'other' })).rejects.toThrow()
  await expect(readHistory(query, { ...target, workspace: '..' })).rejects.toThrow()
  await expect(readHistory({ open: async () => ({ header: { ...session, origin: 'subagent' }, read, close }) }, target)).rejects.toThrow()
  expect(read).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledTimes(3)
})

it('读取事件失败仍释放只读句柄', async () => {
  const close = vi.fn(async () => {})
  const query = { open: async () => ({ header: session, read: async () => { throw new Error('读取失败') }, close }) }
  await expect(readHistory(query, target)).rejects.toThrow('读取失败')
  expect(close).toHaveBeenCalledOnce()
})

it.each([
  ['read', { file_path: 'fixture.txt' }, { toolName: 'read', action: 'read' }],
  ['mcp__gugu__gugu_search_tools', {}, { serverName: 'gugu', toolName: 'gugu_search_tools' }],
] as const)('DSH 实时和历史都识别 title 中的 %s', (title, rawInput, expected) => {
  const started = toolUpdate('session/update', {
    update: { sessionUpdate: 'tool_call', toolCallId: 'fixture', title, kind: 'other', rawInput },
  }, 'dsh')!
  expect(mergeTool(started)).toMatchObject(expected)
  expect(dshHistoryTool({ toolId: 'fixture', title, status: 'completed', updatedAt: '', input: JSON.stringify(rawInput) }))
    .toMatchObject(expected)
})
