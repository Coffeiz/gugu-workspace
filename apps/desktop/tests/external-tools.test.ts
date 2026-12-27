import { expect, it, vi } from 'vitest'
import { localTools } from '../src/main/modules/external-agents/local-tools.js'

function fixture() {
  const row = { id: 1, title: '月报', content: '正文', data: {}, payload: '指令', date: '2026-01-01', time: '09:00', endTime: '10:00' }
  const host = {
    async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      switch (method) {
        case 'projects.board.list': return { items: [row] } as T
        case 'calendar.list':
        case 'mind.canvases.list':
        case 'mind.notes.list': return [row] as T
        case 'schedules.list': return (params.before === 2
          ? { tasks: [row], nextBefore: null }
          : { tasks: [{ id: 2, name: '周报' }], nextBefore: 2 }) as T
        default: throw new Error()
      }
    },
  }
  const unused = async (): Promise<never> => { throw new Error() }
  return localTools(host, { resolveRunModelSelection: unused, listForChat: unused }, unused,
    async () => [{ id: 'a', name: '月报', location: { value: '本机路径' } }])
}

it('按授权目录搜索原名，拒绝额外参数，六类查询只返回必要字段', async () => {
  const tools = fixture()
  const catalog = tools.catalog(['gugu'])
  expect(tools.search(catalog, { names: ['note_search', 'shell'] }))
    .toMatchObject({ results: [{ schema: { function: { name: 'note_search' } } }], rejected: ['shell'] })
  expect(catalog.find(t => t.name === 'session_set')?.inputSchema.required).toEqual(['action'])
  expect(tools.parse('session_set', { action: 'set', workspace_id: 'personal' })).toEqual({ action: 'set', workspace_id: 'personal' })
  for (const args of [{ action: 'get', workspace_id: 1 }, { action: 'set', workspace_id: '/tmp' },
    { action: 'set', workspace_id: 'personal', model_id: 'other' }])
    expect(() => tools.parse('session_set', args)).toThrow()
  for (const name of ['list_projects', 'note_search', 'canvas_list', 'list_events', 'list_scheduled_tasks', 'list_workspaces']) {
    expect(catalog.some(t => t.name === name)).toBe(true)
    expect(() => tools.parse(name, { owner: 'other' })).toThrow()
    const args = tools.parse(name, { query: ' 月报 ' })
    await expect(tools.call(name, args, 'test', () => {})).resolves.toEqual([{
      id: name === 'list_workspaces' ? 'a' : 1, ...(name === 'list_workspaces' ? { workspace_id: 'a' } : {}), title: '月报',
      ...(name === 'list_events' ? { date: '2026-01-01', time: '09:00', end_time: '10:00' } : {}),
    }])
  }
})

it('读取首批任务时撤权，终止查询且不返回部分数据', async () => {
  let active = true
  await expect(fixture().call('list_scheduled_tasks', { query: '月报' }, 'test', () => {
    if (!active) throw new Error('已撤权')
    active = false
  })).rejects.toThrow('已撤权')
})


it('发给内置会话只使用发起方审批，未批准不启动目标任务', async () => {
  const start = vi.fn((_params: unknown) => ({ user_message_id: 2, run_id: 'run' }))
  const host = {
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (method === 'agent.sessions.list') return [{ id: 1, title: '待办' }] as T
      if (method === 'agent.sessions.model') return { preferences: {} } as T
      if (method === 'agent.sessions.startRun') return start(params) as T
      throw new Error()
    },
  }
  const dialog = vi.fn(async () => false)
  const tools = localTools(host, {
    resolveRunModelSelection: vi.fn().mockResolvedValue({ id: 'test', config: { model: 'example' } }),
    listForChat: async () => { throw new Error() },
  }, dialog, async () => [])
  const approve = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const send = () => tools.call('session_send', { session_id: 1, message: '核对待办' }, 'request', () => {}, approve,
    { driverId: 'codex', sessionTitle: '月报', sessionNumber: 2147483649 })
  await send()
  expect(approve).toHaveBeenCalledWith('咕咕 · 待办', '核对待办')
  expect(start).not.toHaveBeenCalled()
  await expect(send()).resolves.toMatchObject({ dispatch: 'started', target_session_id: 1 })
  expect(start).toHaveBeenCalledTimes(1)
  expect(start).toHaveBeenCalledWith(expect.objectContaining({
    text: '核对待办', agentSource: { driver: 'Codex', title: '月报', id: 2147483649 },
  }))
  expect(dialog).not.toHaveBeenCalled()
})

it('咕咕自身切换携带可信运行标识，外部 MCP 切换咕咕只允许空闲目标，拒绝确认不提交', async () => {
  const applied: unknown[] = []
  const host = {
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (method === 'agent.sessions.list') return [{ id: 1, title: '待办' }] as T
      const result = { changed: true, previous: { workspace_name: '资料' }, current: { workspace_name: '个人文件' } }
      if (method === 'agent.sessions.workspace') return { version: 'plan', result } as T
      if (method === 'agent.sessions.setWorkspace') {
        applied.push(params)
        return { result } as T
      }
      throw new Error()
    },
  }
  const unused = async (): Promise<never> => { throw new Error() }
  const confirm = vi.fn(async () => true).mockResolvedValueOnce(false)
  const tools = localTools(host, { resolveRunModelSelection: unused, listForChat: unused }, confirm, async () => [])
  const set = (driverId: 'gugu' | 'codex') => tools.call('session_set',
    { action: 'set', session_id: 1, workspace_id: 'personal' }, driverId, () => {}, undefined,
    { driverId, sessionNumber: driverId === 'gugu' ? 1 : 2147483649, sessionTitle: '会话' }, 'run')
  expect(await set('codex')).toHaveProperty('error')
  expect(applied).toHaveLength(0)
  await set('codex')
  expect(applied[0]).not.toHaveProperty('selfRun')
  await set('gugu')
  expect(applied[1]).toMatchObject({ selfRun: 'run', confirmed: 'plan', directoryId: 'personal' })
})
