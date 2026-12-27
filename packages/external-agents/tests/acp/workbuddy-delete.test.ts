import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import { conversationGateway } from '../../src/server/drivers/acp/workbuddy/conversations.js'
import { Frames, WriterBusy } from '../../src/server/rpc.js'

afterEach(() => vi.unstubAllGlobals())

function fixture() {
  const workspace = realpathSync(tmpdir())
  const gateway = conversationGateway()
  const id = randomUUID()
  const sibling = randomUUID()
  const validate = vi.fn(async () => {})
  const remove = (missingOnly = false) => gateway.remove(id, workspace, missingOnly, validate)
  const frames = new Frames(true, gateway.banner)
  frames.push(Buffer.from('  Endpoint   http://127.'), vi.fn())
  frames.push(Buffer.from('0.0.1:12345\n{"result":{}}\n'), vi.fn())
  const row = { id, cwd: workspace, isCurrent: false }
  const history = () => Response.json({ data: { sessionId: id } })
  const missing = () => Response.json({ error: { code: 'SESSION_NOT_FOUND' } }, { status: 404 })
  const list = (sessions: unknown[] = [row, { ...row, id: sibling }]) => Response.json({ data: { sessions } })
  const request = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', request)
  return { gateway, request, remove, history, missing, list, row, validate, id, workspace }
}

it('WorkBuddy 只删除工作区匹配的目标，收到成功回执后再核实历史缺失', async () => {
  const { request, remove, history, missing, list, validate, id, workspace } = fixture()
  request.mockResolvedValueOnce(list()).mockResolvedValueOnce(history())
    .mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(missing())
  await remove()
  expect(validate).toHaveBeenCalledOnce()
  expect(request.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET', 'DELETE', 'GET'])
  expect(request.mock.calls[2]?.[0]).toBe('http://127.0.0.1:12345/api/v1/sessions/' + id + '?cwd=' + encodeURIComponent(workspace))
  expect(request.mock.calls.every(([, init]) => init?.redirect === 'error')).toBe(true)
})

it.each(['目录不匹配', '重复', '占用', '核对', '身份变化', '历史不匹配'])('WorkBuddy %s 时不发删除请求', async reason => {
  const { request, remove, history, list, row, validate } = fixture()
  if (reason === '目录不匹配') row.cwd = process.cwd()
  if (reason === '占用') row.isCurrent = true
  if (reason === '身份变化') validate.mockRejectedValueOnce(new Error())
  request.mockResolvedValueOnce(list(reason === '重复' ? [row, row] : [row]))
    .mockResolvedValueOnce(reason === '历史不匹配' ? Response.json({ data: { sessionId: randomUUID() } }) : history())
  await expect(remove(reason === '核对')).rejects.toThrow(reason === '占用' || reason === '核对' ? WriterBusy : Error)
  expect(request.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
})

it.each(['超时', '仍存在', '普通404', '响应异常'])('WorkBuddy 删除后%s 时不确认成功、不重复请求', async reason => {
  const { request, remove, history, list } = fixture()
  request.mockResolvedValueOnce(list()).mockResolvedValueOnce(history())
  if (reason === '超时') request.mockRejectedValueOnce(new Error())
  else request.mockResolvedValueOnce(new Response(null, { status: reason === '响应异常' ? 500 : 204 }))
    .mockResolvedValueOnce(reason === '普通404' ? Response.json({}, { status: 404 }) : history())
  await expect(remove()).rejects.toThrow()
  expect(request.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(1)
})

it('WorkBuddy 明确缺失时只清理绑定，不调用删除', async () => {
  const { request, remove, missing, list } = fixture()
  request.mockResolvedValueOnce(list([])).mockResolvedValueOnce(missing())
  await remove(true)
  expect(request).toHaveBeenCalledTimes(2)
})

it('WorkBuddy 不向外部地址、Web UI 行或未核实的会话 ID 发送请求', async () => {
  const { workspace, request, id } = fixture()
  const gateway = conversationGateway()
  gateway.banner('Endpoint https://example.invalid:12345')
  gateway.banner('Web UI http://127.0.0.1:12345')
  await expect(gateway.remove(id, workspace, false, vi.fn())).rejects.toThrow()
  gateway.banner('Endpoint http://127.0.0.1:12345')
  await expect(gateway.remove(id.slice(0, 8), workspace, false, vi.fn())).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
})

it.each([204, 404])('WorkBuddy 只向已验证的会话提交标题，处理状态 %s', async status => {
  const { gateway, request, history, list, validate, id, workspace } = fixture()
  request.mockResolvedValueOnce(list()).mockResolvedValueOnce(history())
    .mockResolvedValueOnce(new Response(null, { status }))
  const result = gateway.rename(id, workspace, '进度', validate)
  if (status === 204) await expect(result).resolves.toBeUndefined()
  else await expect(result).rejects.toThrow()
  expect(validate).toHaveBeenCalledOnce()
  expect(request.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET', 'POST'])
  expect(request.mock.calls[2]?.[0]).toContain('/sessions/' + id + '/rename?')
  expect(request.mock.calls[2]?.[1]).toMatchObject({ body: JSON.stringify({ name: '进度' }), redirect: 'error' })
})
