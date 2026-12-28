import { expect, it, vi } from 'vitest'
import { localTools } from '../src/main/modules/external-agents/local-tools.js'

function fixture() {
  const host = {
    async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      if (method !== 'external.read') throw new Error()
      return params as T
    },
  }
  const unused = async (): Promise<never> => { throw new Error() }
  return localTools(host, { resolveRunModelSelection: unused, listForChat: unused },
    async () => [{ id: 'desktop:11111111-1111-4111-8111-111111111111', name: '月报', location: { kind: 'host_absolute', value: '/example' } },
      { id: 'desktop:22222222-2222-4222-8222-222222222222', name: '月报', available: false }])
}

it('按授权目录搜索原名，拒绝额外参数，六类查询按同一契约校验，工作区去重并剔除路径', async () => {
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
    expect(() => tools.parse(name, { limit: 51 })).toThrow()
    expect(() => tools.parse(name, { include_content: true })).toThrow()
    const schema = catalog.find(t => t.name === name)!.inputSchema
    expect(schema).toMatchObject({ additionalProperties: false, properties: { limit: { maximum: 50 } } })
    const value = await tools.call(name, args, 'test', () => {})
    if (name === 'list_workspaces') expect(value).toEqual([{
      workspace_id: 'desktop:11111111-1111-4111-8111-111111111111', name: '月报',
    }])
    else expect(value).toEqual({ name, args: { query: '月报' } })
  }
})

it('读取任务时撤权，终止查询且不返回部分数据', async () => {
  let active = true
  await expect(fixture().call('list_scheduled_tasks', { query: '月报' }, 'test', () => {
    if (!active) throw new Error('已撤权')
    active = false
  })).rejects.toThrow('已撤权')
})


it('已授权外部会话直接向同账号咕咕会话投递，拒绝不可见目标', async () => {
  let visible = true
  const start = vi.fn((_params: unknown) => ({ user_message_id: 2, run_id: 'run' }))
  const host = {
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (method === 'external.read') return (visible ? { session_id: 1, title: '待办', execution_phase: 'idle' } : null) as T
      if (method === 'agent.sessions.model') return { preferences: {} } as T
      if (method === 'agent.sessions.startRun') return start(params) as T
      throw new Error()
    },
  }
  const dialog = vi.fn(async () => false)
  const tools = localTools(host, {
    resolveRunModelSelection: vi.fn().mockResolvedValue({ id: 'test', config: { model: 'example' } }),
    listForChat: async () => { throw new Error() },
  }, async () => [])
  const permissions = { validateSend() {}, settings: dialog, detail: dialog, root: async () => '' }
  const send = () => tools.call('session_send', { session_id: 1, message: '核对待办' }, 'request', () => {}, permissions,
    { driverId: 'codex', sessionTitle: '月报', sessionNumber: 2147483649 })
  await expect(send()).resolves.toMatchObject({ dispatch: 'started', target_session_id: 1 })
  expect(start).toHaveBeenCalledTimes(1)
  expect(start).toHaveBeenCalledWith(expect.objectContaining({
    text: '核对待办', agentSource: { driver: 'Codex', title: '月报', id: 2147483649 },
  }))
  for (const [driverId, driver] of [['dsh', 'DeepSeek Harness'], ['workbuddy', 'WorkBuddy']] as const) {
    start.mockReturnValueOnce({ user_message_id: 2, run_id: 'run', replayed: true } as ReturnType<typeof start>)
    await expect(tools.call('session_send', { session_id: 1, message: '核对待办' }, driverId, () => {}, permissions,
      { driverId, sessionTitle: '月报', sessionNumber: 2147483649 })).resolves.toMatchObject({ dispatch: 'replayed' })
    expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ agentSource: expect.objectContaining({ driver }) }))
  }
  visible = false
  start.mockClear()
  await expect(tools.call('session_send', { session_id: 1, message: '回信' }, 'hidden', () => {}, permissions,
    { driverId: 'dsh', sessionTitle: '月报', sessionNumber: 2147483649 })).resolves.toMatchObject({ code: 'target_unavailable' })
  expect(start).not.toHaveBeenCalled()
  expect(dialog).not.toHaveBeenCalled()
})

it('咕咕自身切换携带可信运行标识，外部 MCP 切换咕咕只允许空闲目标，拒绝确认不提交', async () => {
  const applied: unknown[] = []
  const host = {
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (method === 'external.read') return { session_id: 1, title: '待办', execution_phase: 'idle' } as T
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
  const confirm = vi.fn(async () => true)
  const settings = vi.fn(async () => true).mockResolvedValueOnce(false)
  const permissions = { settings, validateSend() { throw new Error() }, detail: unused, root: unused }
  const tools = localTools(host, { resolveRunModelSelection: unused, listForChat: unused }, async () => [])
  const set = (driverId: 'gugu' | 'codex') => tools.call('session_set',
    { action: 'set', session_id: 1, workspace_id: 'personal' }, driverId, () => {}, driverId === 'codex' ? permissions : undefined,
    { driverId, sessionNumber: driverId === 'gugu' ? 1 : 2147483649, sessionTitle: '会话' }, 'run', driverId === 'gugu' ? confirm : undefined)
  expect(await set('codex')).toHaveProperty('error')
  expect(applied).toHaveLength(0)
  await set('codex')
  expect(applied[0]).not.toHaveProperty('selfRun')
  expect(settings).toHaveBeenCalledTimes(2)
  expect(confirm).not.toHaveBeenCalled()
  await set('gugu')
  expect(confirm).toHaveBeenCalledOnce()
  expect(applied[1]).toMatchObject({ selfRun: 'run', confirmed: 'plan', directoryId: 'personal' })
})

it('外部修改咕咕模型与档位仅走发起会话权限，查询和无变化不申请，拒绝不写入', async () => {
  const writes: unknown[] = []
  const host = {
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (method === 'external.read') return { session_id: 1, title: '待办', execution_phase: 'idle' } as T
      if (method !== 'agent.sessions.model') throw new Error()
      if (params && typeof params === 'object' && 'modelId' in params) writes.push(params)
      return { preferences: {}, modelId: 'first', version: 3 } as T
    },
  }
  const unused = async (): Promise<never> => { throw new Error() }
  const settings = vi.fn(async () => true).mockResolvedValueOnce(false)
  const tools = localTools(host, { resolveRunModelSelection: unused,
    listForChat: vi.fn().mockResolvedValue({ items: [{ id: 'first' }, { id: 'second', reasoningEfforts: ['high'] }] }),
  }, async () => [])
  const call = (args: Record<string, unknown>) => tools.call('session_set', { session_id: 1, ...args },
    'request', () => {}, { settings, validateSend() { throw new Error() }, detail: unused, root: unused },
    { driverId: 'codex', sessionNumber: 2147483649, sessionTitle: '月报' })
  await call({ action: 'get' })
  await call({ action: 'set', model_id: 'first' })
  expect(settings).not.toHaveBeenCalled()
  const change = { action: 'set', model_id: 'second', reasoning_effort: 'high' }
  expect(await call(change)).toHaveProperty('error')
  expect(writes).toHaveLength(0)
  await call(change)
  expect(settings).toHaveBeenCalledTimes(2)
  expect(writes).toEqual([expect.objectContaining({ version: 3, modelId: 'second', effort: 'high' })])
})

it('隔离桌面 Core 经 MCP stdio 返回共享结果，CLI 保持 JSON，撤权后拒绝读取', async ({ onTestFinished }) => {
  const { DatabaseSync } = await import('node:sqlite')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { randomUUID } = await import('node:crypto')
  const { spawn } = await import('node:child_process')
  const { createInterface } = await import('node:readline')
  const { CoreHost } = await import('../src/main/core-host.js')
  const { migrateExternalAgents } = await import('@gugu/database/sqlite/external-agents')
  const { ExternalDirectory, ExternalService, Registry } = await import('@gugu/external-agents/server')
  const { openMcp } = await import('../../../packages/external-agents/src/server/mcp.js')
  const { desktopCliSettings, startDesktopCli } = await import('../src/main/desktop-cli.js')
  const root = await mkdtemp(join(tmpdir(), 'gugu-external-read-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const host = await CoreHost.launch(process.execPath, fileURLToPath(import.meta.resolve('@gugu/core/desktop/stdio')),
    join(root, 'core.db'), undefined, undefined, undefined, undefined,
    fileURLToPath(new URL('../.tools/agent/runtime.mjs', import.meta.url)))
  onTestFinished(() => host.close())
  await host.request('projects.board.create', { fields: { name: '月报', status: 'active' } }, randomUUID())
  const { token } = desktopCliSettings({ dev: true, packaged: false, smoke: false }, {})!
  const cli = await startDesktopCli(0, token, new Map([
    ['projects:GET', (_id, _fields, collection, offset) => host.request('projects.board.list', { collection, offset })],
  ]))
  onTestFinished(() => new Promise<void>(resolve => cli.close(() => resolve())))
  const address = cli.address()
  if (!address || typeof address === 'string') throw new Error('命令行未监听')
  const response = await fetch('http://127.0.0.1:' + address.port + '/api/v1/projects', {
    headers: { Authorization: 'Bearer ' + token },
  })
  const page = await response.json() as { items: { id: number; name: string }[] }
  expect(page.items).toMatchObject([{ name: '月报', status: 'active' }])

  const db = new DatabaseSync(':memory:')
  onTestFinished(() => db.close())
  migrateExternalAgents(db, 'apply')
  const store = new Registry(db, 'owner')
  const { id } = store.create({ driver: 'codex', instance: 'test', native: 'native', directory: 'personal',
    workspace: root, identity: 'i', title: '测试' })
  const service = new ExternalService(store, async () => ({ path: root, identity: 'i' }), () => {})
  service.connected = () => true
  store.setMcp('codex', true)
  store.advance(store.record(id, 'one', 'digest')!, 'running', 1)
  const unused = async (): Promise<never> => { throw new Error('禁止模型调用') }
  const tools = localTools(host, { resolveRunModelSelection: unused, listForChat: unused }, async () => [])
  const directory = new ExternalDirectory(store, service, { ...tools, check() {} })
  const bridge = await openMcp(directory.access(id)!)
  onTestFinished(() => bridge.close())
  const client = spawn(bridge.command, bridge.args, { env: bridge.env })
  onTestFinished(() => { client.kill() })
  const lines = createInterface({ input: client.stdout })[Symbol.asyncIterator]()
  let seq = 0
  async function call(name: string, args: object) {
    client.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: 'tools/call', params: { name, arguments: args } }) + '\n')
    return JSON.parse((await lines.next()).value!)
  }
  const discovery = await call('gugu_search_tools', { names: ['list_projects'] })
  expect(discovery.result.structuredContent.results[0].schema.function.name).toBe('list_projects')
  const input = { tool_name: 'list_projects', arguments: { query: '月报' } }
  const result = (await call('gugu_call_tool', input)).result
  expect(result.isError).toBe(false)
  expect(result.content[0].text).toContain('[tool_result]list_projects · success')
  expect(result.content[0].text).toContain('[id]' + page.items[0]!.id)
  expect(result.content[0].text).toContain('[name]月报')
  expect(result.content[0].text).not.toContain('[contact_id]')
  for (const tool_name of ['list_events', 'note_search', 'canvas_list', 'list_scheduled_tasks', 'list_workspaces', 'session_list']) {
    const record = await call('gugu_call_tool', { tool_name, arguments: {} })
    expect(record.result.content[0].text).toContain('[tool_result]' + tool_name + ' · success')
  }
  for (const tool_name of ['session_send', 'session_set']) {
    const args = tool_name === 'session_send' ? { message: '测试' } : { action: 'get' }
    const record = await call('gugu_call_tool', { tool_name, arguments: { ...args, session_id: 99 } })
    expect(record.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('[tool_result]' + tool_name + ' · error') }] })
  }
  const missing = await call('gugu_call_tool', { tool_name: 'session_read', arguments: { session_id: 99 } })
  expect(missing.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('[tool_result]session_read · error') }] })
  expect((await call('gugu_call_tool', { ...input, arguments: { archived: true } })).error.code).toBe(-32602)
  const get = { tool_name: 'get_project', arguments: { project_id: page.items[0]!.id } }
  expect((await call('gugu_call_tool', get)).result.isError).toBe(true)
  const gate = vi.spyOn(service, 'approveTool').mockResolvedValue(true)
  const module = (await call('gugu_search_tools', { module: 'note' })).result
  expect(module.structuredContent.results).toContainEqual({ name: 'note_create', description: expect.any(String) })
  const project = (await call('gugu_call_tool', get)).result
  expect(project.content[0].text).toContain('[name]月报')
  expect(project.content[0].text).not.toMatch(/\[(contact_id|client|location|files)\]/)
  for (const [tool_name, args] of Object.entries({
    note_get: { node_id: 999 }, canvas_get: { canvas_id: 999 }, get_scheduled_task: { task_id: 999 },
  })) {
    expect((await call('gugu_call_tool', { tool_name, arguments: args })).result.isError).toBe(true)
  }
  expect(gate).toHaveBeenCalledTimes(4)
  const media = (path: string) => call('gugu_call_tool', { tool_name: 'view_media', arguments: { path } })
  for (const path of ['/etc/example', '../example', 'a/../b', 'https://example.invalid', 'C:\\test', 'a\nb'])
    expect((await media(path)).error.code).toBe(-32602)
  expect(gate).toHaveBeenCalledTimes(4)
  const created = await call('gugu_call_tool', { tool_name: 'note_create', arguments: { content: '隔离测试笔记' } })
  expect(created.result.content[0].text).toContain('[node_id]')
  expect(created.result.content[0].text).not.toContain('隔离测试笔记')
  expect(gate).toHaveBeenLastCalledWith(expect.anything(), expect.any(String), expect.any(String), 'write', false)
  const { writeFile, symlink } = await import('node:fs/promises')
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  await writeFile(join(root, 'test.png'), Buffer.from(png, 'base64'))
  const image = (await media('test.png')).result
  expect(image.content[1]).toEqual({ type: 'image', mimeType: 'image/png', data: png })
  expect(image.content[0].text).not.toContain(png)
  await writeFile(join(root, 'invalid.png'), '伪装图片')
  expect((await media('invalid.png')).result.isError).toBe(true)
  if (process.platform !== 'win32') {
    await symlink(join(root, 'test.png'), join(root, 'link.png'))
    expect((await media('link.png')).result.isError).toBe(true)
  }
  gate.mockImplementationOnce(async () => { store.setMcp('codex', false); return true })
  expect((await call('gugu_call_tool', get)).error.code).toBe(-32602)
  expect((await call('gugu_call_tool', input)).error.code).toBe(-32602)
}, 30000)

it('模型投影保留等待、部分成功与未知状态，不把错误和内部字段重复注入文本', () => {
  const tools = fixture()
  expect(tools.project('session_send', { dispatch: 'replayed', run_id: undefined }).text)
    .toBe('[tool_result]session_send · success\n[dispatch]replayed')
  for (const status of ['partial', 'unknown']) {
    const result = tools.project('session_set', { status, error: '需要核对', _schema_recovery: true })
    expect(result).toEqual({ text: '[tool_result]session_set · ' + status + '\n[error]需要核对', isError: true })
  }
  expect(tools.project('session_send', { pending: true, interaction_id: 'private' }))
    .toEqual({ text: '[tool_result]session_send · waiting', isError: false })
  expect(tools.project('session_read', { messages: [{ content: '第一行\n第二行' }] }).text)
    .toContain('[content]\n```')
})

it('五个业务域在隔离 Core 写入，保留版本、原文、画布原子性和审批边界', async ({ onTestFinished }) => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { CoreHost } = await import('../src/main/core-host.js')
  const root = await mkdtemp(join(tmpdir(), 'external-write-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const host = await CoreHost.launch(process.execPath, fileURLToPath(import.meta.resolve('@gugu/core/desktop/stdio')),
    join(root, 'core.db'), undefined, undefined, undefined, undefined,
    fileURLToPath(new URL('../.tools/agent/runtime.mjs', import.meta.url)))
  onTestFinished(() => host.close())
  const unused = async (): Promise<never> => { throw new Error('意外调用') }
  const { runExternalTask } = await import('../src/main/modules/scheduled-tasks/ipc.js')
  const notify = vi.fn(async () => '已通知')
  const tools = localTools(host, { resolveRunModelSelection: unused, listForChat: unused }, async () => [], {
    projectLifecycle: (id, action) => host.request('projects.board.' + action, { id }),
    runTask: (id, valid) => runExternalTask(host, id, valid, notify),
  })
  const write = vi.fn(async (_summary: string, _force: boolean) => true)
  let active = true
  const call = async (name: string, args: Record<string, unknown>) => tools.call(name, args, 'test',
    () => { if (!active) throw new Error('已撤权') },
    { write, detail: async () => true, settings: unused, validateSend() { throw new Error() }, root: unused }) as Promise<Record<string, number>>
  const catalog = tools.catalog(['gugu'])
  const summary = tools.search(catalog, { module: 'note' }) as { results: { name: string }[] }
  expect(summary.results.map(r => r.name)).toContain('note_append')
  expect(JSON.stringify(summary)).not.toContain('inputSchema')
  expect(() => tools.parse('note_create', { content: '笔记', owner: 'other' })).toThrow()
  expect(() => tools.parse('update_scheduled_task', { task_id: 1, authorized_tools: ['shell'] })).toThrow()
  write.mockResolvedValueOnce(false)
  expect(await call('note_create', { content: '不应写入' })).toHaveProperty('error')
  write.mockImplementationOnce(async () => { active = false; return true })
  await expect(call('note_create', { content: '撤权' })).rejects.toThrow('已撤权')
  active = true
  expect(await host.request('mind.notes.list')).toEqual([])
  const { node_id } = await call('note_create', { content: '原文' })
  const note = await call('note_append', { node_id, content: '\n追加' })
  expect(await host.request('mind.notes.get', { id: node_id })).toMatchObject({ contentMd: '原文\n追加' })
  await call('note_update', { node_id, version: note.version, content: '更新' })
  expect(await call('note_update', { node_id, version: note.version, content: '过期' }))
    .toMatchObject({ status: 'error', error: expect.any(String) })
  expect(await host.request('mind.notes.get', { id: node_id })).toMatchObject({ contentMd: '更新' })
  await call('note_delete', { node_id })
  expect(write).toHaveBeenLastCalledWith(expect.any(String), true)
  const { project_id } = await call('create_project', { project_name: '项目', start_date: '2030-01-01', deadline: '2030-01-02' })
  await call('update_project', { project_id, name: '新标题' })
  await call('add_stage', { project_id, label: '评审' })
  await call('update_stage', { project_id, stage: '评审', add: ['验收'] })
  expect(JSON.stringify(await host.request('projects.board.get', { id: project_id }))).toContain('验收')
  await call('archive_project', { project_id, archived: true })
  expect(await call('list_inactive_projects', { collection: 'archived' })).toMatchObject([{ project_id }])
  await call('delete_project', { project_id })
  await call('restore_project', { project_id })
  const { event_id } = await call('create_event', { title: '活动', date: '2030-01-01' })
  const event = await call('get_event', { event_id })
  const changed = await call('update_event', { event_id, version: event.version, title: '活动更新' })
  await call('delete_event', { event_id, version: changed.version })
  const { canvas_id } = await call('canvas_create', { title: '画布' })
  await call('canvas_update', { canvas_id, title: '重命名' })
  const create = { kind: 'create_note', content: '画布内容' }
  const batch = { canvas_id, request_id: 'first', operations: [create] }
  await expect(call('canvas_batch', { ...batch, request_id: 'rollback', operations: [create, { kind: 'remove_item', item_id: 999 }] })).rejects.toThrow()
  expect(await host.request('mind.canvases.items.list', { canvasId: canvas_id })).toEqual([])
  const result = await call('canvas_batch', batch)
  expect(JSON.stringify(result)).not.toContain('画布内容')
  expect(await call('canvas_batch', batch)).toEqual(result)
  const items = await host.request<{ nodeId: number }[]>('mind.canvases.items.list', { canvasId: canvas_id })
  expect(items).toHaveLength(1)
  const key = { node_id: items[0]!.nodeId }
  const memo = await call('canvas_get_note', { canvas_id, ...key })
  expect(memo).toMatchObject({ content: '画布内容' })
  await call('canvas_update_note', { ...key, version: memo.version, content: '改' })
  await call('canvas_batch', { canvas_id, request_id: 'place',
    operations: [{ kind: 'add_node', ref_type: 'project', ref_id: project_id }] })
  const placed = await host.request<{ nodeId: number; id: number }[]>('mind.canvases.items.list', { canvasId: canvas_id })
  const target = placed.find(item => item.nodeId !== key.node_id)!
  const linked = await call('canvas_batch', { canvas_id, request_id: 'link', operations: [
    { kind: 'update_item', item_id: target.id, x: 600, y: 100 },
    { kind: 'connect', source_node_id: key.node_id, target_node_id: target.nodeId },
  ] })
  expect(linked).toMatchObject({ atomic: true, operations: [{ item_id: target.id }, { relation_id: expect.any(Number) }] })
  const [relation] = await host.request<{ id: number }[]>('mind.canvases.relations.list', { canvasId: canvas_id })
  await call('canvas_disconnect', { canvas_id, relation_id: relation!.id })
  expect(await host.request('mind.canvases.relations.list', { canvasId: canvas_id })).toEqual([])
  const other = await call('canvas_create', { title: '另一张画布' })
  await expect(call('canvas_batch', { canvas_id: other.canvas_id, request_id: 'wrong',
    operations: [{ kind: 'delete_note', ...key }] })).rejects.toThrow()
  expect(write).toHaveBeenLastCalledWith(expect.any(String), true)
  expect(await call('canvas_get_note', { canvas_id, ...key })).toMatchObject({ content: '改' })
  await call('canvas_delete', { canvas_id })
  const { task_id } = await call('create_scheduled_task', { name: '提醒', instruction: '检查', execution_mode: 'reminder',
    schedule_kind: 'once', start_at: '2099-09-05T18:30:00', enabled: false })
  await call('update_scheduled_task', { task_id, enabled: true })
  expect(await host.request('schedules.get', { id: task_id })).toMatchObject({ enabled: true })
  await call('run_scheduled_task', { task_id })
  expect(notify).toHaveBeenCalledWith({ id: task_id, name: '提醒', payload: '检查' })
  await call('delete_scheduled_task', { task_id })
}, 30000)
