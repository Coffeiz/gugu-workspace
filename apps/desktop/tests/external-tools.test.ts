import { expect, it, vi } from 'vitest'
import { DesktopError } from '../src/main/core-host.js'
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
  const catalog = tools.catalog(['gugu'], true)
  expect(tools.search(catalog, { names: ['note_search', 'shell'] }))
    .toMatchObject({ results: [{ schema: { function: { name: 'note_search' } } }], rejected: ['shell'] })
  expect(catalog.filter(t=>t.name.startsWith('agent_')).map(t=>t.name).sort()).toEqual(
    ['agent_cancel','agent_create','agent_list','agent_read','agent_respond','agent_send','agent_set','agent_wait'])
  const agentSchemas = JSON.stringify(catalog.filter(tool => tool.name.startsWith('agent_')))
  expect(agentSchemas).not.toMatch(/subagent|child:|agent_id|resource_refs|allow_background_report/)
  for (const name of ['agent_create', 'agent_list']) {
    const schema = catalog.find(tool => tool.name === name)?.inputSchema as {
      properties?: Record<string, unknown>
      anyOf?: Array<{ properties?: Record<string, unknown> }>
    } | undefined
    expect(schema).toBeDefined()
    expect(schema?.properties?.type).toBeUndefined()
    for (const branch of schema?.anyOf ?? []) {
      expect(branch.properties?.type).toBeUndefined()
    }
    expect(tools.collaboration?.(name, { type: 'session' })).toBeNull()
  }
  expect(tools.collaboration?.('agent_list', { type: 'subagent' })).toBeNull()
  expect(tools.collaboration?.('agent_create', { type: 'subagent', agent_id: 'builtin:searcher', task: '核对' })).toBeNull()
  expect(catalog.some(t=>t.name.startsWith('session_'))).toBe(false)
  expect(tools.collaboration?.('agent_set',{target:'session:3'})).toEqual({action:'getSessionSettings',name:'agent_set',args:{session_id:3,action:'get'}})
  expect(tools.collaboration?.('agent_set',{target:'session:3',action:'set',approval_mode:'auto',approval_scope:'session',revision:'1'})).toBeNull()
  expect(tools.parse('agent_set', { action: 'set', workspace_id: 'personal' })).toEqual({ action: 'set', workspace_id: 'personal' })
  for (const args of [{ action: 'get', workspace_id: 1 }, { action: 'set', workspace_id: '/tmp' },
    { action: 'set', workspace_id: 'personal', model_id: 'other' }])
    expect(() => tools.parse('agent_set', args)).toThrow()
  for (const name of ['list_projects', 'note_search', 'canvas_list', 'list_events', 'list_scheduled_tasks', 'list_workspaces']) {
    expect(catalog.some(t => t.name === name)).toBe(true)
    expect(() => tools.parse(name, { owner: 'other' })).toThrow()
    const args = tools.parse(name, { query: ' 月报 ' })
    expect(() => tools.parse(name, { limit: 51 })).toThrow()
    expect(() => tools.parse(name, { offset: -1 })).toThrow()
    expect(tools.parse(name, { offset: '50' })).toEqual({ offset: 50 })
    expect(() => tools.parse(name, { include_content: true })).toThrow()
    const schema = catalog.find(t => t.name === name)!.inputSchema
    expect(schema).toMatchObject({ additionalProperties: false, properties: { limit: { maximum: 50 } } })
    const value = await tools.call(name, args, 'test', () => {})
    if (name === 'list_workspaces') expect(value).toEqual({ total: 1, has_more: false, next_offset: null, items: [{
      workspace_id: 'desktop:11111111-1111-4111-8111-111111111111', name: '月报',
    }] })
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


it('四个驱动只携带宿主签发的当轮来源进入共享投递，缺少运行身份时拒绝', async () => {
  const request = vi.fn(async (_method:string,_params:unknown):Promise<any>=>({ dispatch:'queued' }))
  const unused=async ():Promise<never>=>{throw new Error()}
  const tools=localTools({request},{resolveRunModelSelection:unused,listForChat:unused},async()=>[])
  const permissions={validateSend:vi.fn(),settings:unused,detail:unused,root:unused}
  for(const driverId of ['codex','antigravity','workbuddy','dsh'] as const) {
    const send=(run?:string)=>tools.call('agent_send',{session_id:1,message:'合成任务',if_busy:'queue'},'key',
      ()=>{},permissions,{driverId,sessionTitle:'合成会话',sessionNumber:2147483649},run)
    await expect(send()).resolves.toMatchObject({code:'source_unavailable'})
    await expect(send('source-run')).resolves.toMatchObject({dispatch:'queued'})
    expect(request).toHaveBeenLastCalledWith('external.inbox',{input:expect.objectContaining({
      source:2147483649,run:'source-run',target:1,queue:true,message:'合成任务',
    })})
  }
  expect(request).toHaveBeenCalledTimes(4)
  expect(permissions.validateSend).toHaveBeenCalledTimes(4)
})

it('其他会话运行时不宣称可切换，确认期间开始运行返回忙碌，通信中断保留未知结果', async () => {
  let code = 'busy'
  const host = {
    async request<T>(method: string): Promise<T> {
      if (method === 'external.read') return { session_id: 1, execution_phase: 'queued' } as T
      if (method === 'agent.sessions.model') return { version: 1, preferences: {} } as T
      if (method === 'agent.sessions.workspace') return { version: 'v', result: { changed: true, previous: {}, current: {} } } as T
      if (code === 'busy') return { code, changed: false, error: '忙碌' } as T
      throw new DesktopError(code, '合成错误')
    },
  }
  const tools = localTools(host, { resolveRunModelSelection: vi.fn(), listForChat: vi.fn().mockResolvedValue({ items: [] }) }, async () => [])
  const call = (args: object) => tools.call('agent_set', { session_id: 1, ...args }, 'req', () => {}, undefined,
    { driverId: 'gugu', sessionTitle: '合成来源', sessionNumber: 2 }, 'run', async () => true)
  expect(await call({ action: 'get' })).toMatchObject({ capabilities: { change_workspace: false } })
  const set = { action: 'set', workspace_id: 'personal' }
  expect(await call(set)).toMatchObject({ code: 'busy', changed: false })
  code = 'transport_failed'
  await expect(call(set)).rejects.toMatchObject({ code })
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
  const set = (driverId: 'gugu' | 'codex') => tools.call('agent_set',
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
  let workspace = 'personal'
  const host = {
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (method === 'external.read') return { session_id: 1, title: '待办', execution_phase: 'idle', workspace_id: workspace } as T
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
  const call = (args: Record<string, unknown>) => tools.call('agent_set', { session_id: 1, ...args },
    'request', () => {}, { settings, validateSend() { throw new Error() }, detail: unused, root: unused },
    { driverId: 'codex', sessionNumber: 2147483649, sessionTitle: '月报' })
  const initial = await call({ action: 'get' }) as { revision: string }
  workspace = 'desktop:11111111-2222-4333-8444-555555555555'
  await expect(call({ action: 'set', model_id: 'second', revision: initial.revision }))
    .resolves.toMatchObject({ code: 'stale_target' })
  expect(writes).toHaveLength(0)
  expect(settings).not.toHaveBeenCalled()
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
  const { ExternalDirectory, ExternalService, Registry } = await import('../../../packages/external-agents/src/server/index.js')
  const { openMcp } = await import('../../../packages/external-agents/src/server/mcp.js')
  const { desktopCliSettings, startDesktopCli } = await import('../src/main/desktop-cli.js')
  const root = await mkdtemp(join(tmpdir(), 'gugu-external-read-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const host = await CoreHost.launch(process.execPath, fileURLToPath(import.meta.resolve('@gugu/agent-host/desktop/stdio')),
    join(root, 'core.db'), undefined, undefined, undefined, undefined,
    fileURLToPath(new URL('../.tools/agent/runtime.mjs', import.meta.url)))
  onTestFinished(() => host.close())
  await host.request('projects.board.create', { fields: { name: '月报', status: 'active' } }, randomUUID())
  const { token } = desktopCliSettings({ dev: true, packaged: false, smoke: false }, {})!
  const { desktopExternalAgents } = await import('../src/main/modules/external-agents/index.js')
  const unused = async (): Promise<never> => { throw new Error('禁止模型调用') }
  const tools = localTools(host, { resolveRunModelSelection: unused, listForChat: unused }, async () => [], undefined, root)
  const agents = desktopExternalAgents({
    owner:'owner', directory:root, tools, report:vi.fn(), available:()=>true, publish:vi.fn(),
    resolve:unused, resolveDrop:unused, resolveHistoryFile:unused, calendar:unused, pickClient:unused,
  })
  onTestFinished(() => agents.close())
  const cli = await startDesktopCli(0, token, new Map([
    ['agent:POST', (_id, fields) => agents.createFromCli(fields)],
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
  const directory = new ExternalDirectory(store, service, { ...tools, check() {} })
  onTestFinished(() => directory.close())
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
  const canSend = vi.spyOn(service, 'canSendFromTool').mockReturnValue(true)
  const discovery = await call('gugu_search_tools', { names: ['list_projects'] })
  expect(discovery.result.structuredContent.results[0].schema.function.name).toBe('list_projects')
  const native = JSON.parse(discovery.result.content[0].text)
  expect(native.results).toEqual([discovery.result.structuredContent.results[0].schema.function])
  expect(native.results[0].parameters.properties.status.enum).toEqual(['pending', 'active', 'done'])
  const filter = (status: unknown) => call('gugu_call_tool', { tool_name: 'list_projects', arguments: { status } })
  expect((await filter(['ACTIVE'])).result.content[0].text).toContain('[name]月报')
  expect((await filter(['pending', 'active'])).result).toMatchObject({
    isError: true, structuredContent: { issues: [{ path: 'status', expected: 'string', received: 'array',
      allowed: ['pending', 'active', 'done'] }] },
  })
  const scoped = { module: 'agent', names: ['agent_send'] }
  expect(await call('gugu_search_tools', scoped)).toMatchObject({
    result: { isError: false, structuredContent: { results: [{ schema: { function: { name: 'agent_send' } } }] } },
  })
  expect(await call('gugu_search_tools', { ...scoped, view: 'guide' })).toMatchObject({
    result: { isError: true, structuredContent: { error: 'tool_input_invalid' } },
  })
  const input = { tool_name: 'list_projects', arguments: { query: '月报' } }
  const result = (await call('gugu_call_tool', input)).result
  expect(result.isError).toBe(false)
  expect(result.content[0].text).toContain('[tool_result]list_projects · success')
  expect(result.content[0].text).toContain('[id]' + page.items[0]!.id)
  expect(result.content[0].text).toContain('[name]月报')
  expect(result.content[0].text).not.toContain('[contact_id]')
  for (const name of ['月报甲', '月报乙'])
    await host.request('projects.board.create', { fields: { name, status: 'active' } }, randomUUID())
  const table = (await call('gugu_call_tool', input)).result.content[0].text
  expect(table).toContain('[items:3]\nid|name|status|stages_done|stages_total\n')
  expect(table).toContain('|' + page.items[0]!.name + '|active|')
  const projectPage = async (offset: number) => (await call('gugu_call_tool', {
    ...input, arguments: { query: '月报', limit: 2, offset },
  })).result.content[0].text
  const first = await projectPage(0)
  expect(first).toContain('[total]3')
  expect(first).toContain('[has_more]true')
  expect(first).toContain('[next_offset]2')
  const last = await projectPage(2)
  expect(last).toContain('[has_more]false')
  for (const title of ['月报甲', '月报乙'])
    expect(Number(first.includes(title)) + Number(last.includes(title))).toBe(1)
  expect(table).not.toMatch(/contact_id|deadline|start_date/)
  for (const tool_name of ['list_events', 'note_search', 'canvas_list', 'list_scheduled_tasks', 'list_workspaces', 'agent_list']) {
    const record = await call('gugu_call_tool', { tool_name, arguments: {} })
    expect(record.result.content[0].text).toContain('[tool_result]' + tool_name + ' · success')
  }
  for (const tool_name of ['agent_send', 'agent_set']) {
    const args = tool_name === 'agent_send' ? { message: '测试' } : {}
    const record = await call('gugu_call_tool', { tool_name, arguments: { ...args, target:'session:99' } })
    expect(record.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('[tool_result]' + tool_name + ' · error') }] })
  }
  const missing = await call('gugu_call_tool', { tool_name: 'agent_read', arguments: { target:'session:99' } })
  expect(missing.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('[tool_result]agent_read · error') }] })
  const extra = await call('gugu_call_tool', { ...input, arguments: { archived: true } })
  expect(extra.result).toMatchObject({ isError:true, content:[{ text:expect.stringContaining('additionalProperties') }] })
  const invalid = await call('gugu_call_tool', { tool_name:'agent_list', arguments:{ status:'completed' } })
  expect(invalid.result).toMatchObject({isError:true,structuredContent:{code:'tool_input_invalid',issues:expect.any(Array)}})
  expect(invalid.result.content[0].text).toContain('status')
  expect(invalid.result.content[0].text).toContain('waiting_input')
  expect(invalid.result.content[0].text).not.toContain('limit')
  const misplaced = await call('gugu_call_tool', { tool_name:'agent_wait', arguments:{
    target:'session:99', delivery_id:'private-ref', background:false, timeout:3,
  } })
  expect(misplaced.result).toMatchObject({ isError:true, structuredContent:{
    code:'tool_input_invalid', usage_hint:expect.stringContaining('targets'),
    example:{targets:[{target:expect.any(String),delivery_id:expect.any(String)}]},
  } })
  expect(misplaced.result.content[0].text).toContain('[example]')
  expect(JSON.stringify(misplaced)).not.toContain('private-ref')
  const invalidWait = await call('gugu_call_tool', { tool_name:'agent_wait', arguments:{ targets:[{target:'session:99'}] } })
  expect(invalidWait.result.isError).toBe(true)
  expect(invalidWait.result.content[0].text).toContain('targets.0')
  expect(invalidWait.result.content[0].text).toContain('oneOf')
  const normalizedList = await call('gugu_call_tool', { tool_name:'agent_list', arguments:{ limit:'5', include_creators:'true' } })
  expect(normalizedList.result.isError).toBe(false)
  const respond = await call('gugu_call_tool', { tool_name:'agent_respond',
    arguments:{ target:'session:99', request_id:'synthetic', response:{ decision:'deny' } } })
  expect(respond.result).toMatchObject({ isError:true, content:[{ text:expect.stringContaining('unsupported') }] })
  const get = { tool_name: 'get_project', arguments: { project_id: page.items[0]!.id } }
  expect((await call('gugu_call_tool', get)).result.isError).toBe(true)
  const gate = vi.spyOn(service, 'approveTool').mockResolvedValue(true)
  const peer = store.create({ driver: 'codex', instance: 'test', native: 'peer', directory: 'personal',
    workspace: root, identity: 'i', title: '合成协作目标' })
  const delivery = store.record(peer.id, 'peer-active', 'synthetic')!
  store.advance(delivery, 'running', 1)
  const target = 'session:' + (peer.number + 2147483647)
  for (const [reference, code] of [
    [{ target, delivery_id: 'missing' }, 'delivery_not_found'],
    [{ target: 'session:2147489999', delivery_id: delivery }, 'target_unavailable'],
  ] as const) {
    const read = await call('gugu_call_tool', { tool_name:'agent_read', arguments:{ ...reference, limit:1 } })
    const wait = await call('gugu_call_tool', { tool_name:'agent_wait', arguments:{
      targets:[reference],
    } })
    for (const response of [read, wait]) {
      expect(response.result).toMatchObject({isError:true, structuredContent:{code}})
      expect(response.result.content[0].text).toContain(code)
    }
    expect(store.pendingWaits()).toEqual([])
  }
  const agentAccess = directory.access(id)!
  const invoke = (tool_name: string, args: object) =>
    agentAccess.call('gugu_call_tool', { tool_name, arguments: args }, 'capability-' + tool_name)
  await expect(invoke('agent_list', { driver: 'codex' })).resolves.toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({ target, capabilities: expect.objectContaining({ send: true, queue_supported: true, send_availability: 'busy' }) }),
    ]),
  })
  gate.mockClear()
  await expect(directory.route('agent_read', { session_id: peer.number + 2147483647,
    view: 'status', delivery_id: delivery }, 'internal-status')).resolves.toMatchObject({
    messages: [], snapshot: { run_id: delivery, delivery_id: delivery, status: 'running' },
  })
  expect(gate).not.toHaveBeenCalled()
  const date = (second: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString()
  const detail = { state:'running', messages: [
    { id:'input', role:'user', text:'合成提问', createdAt:date(0) },
    { id:'tool', role:'assistant', text:'', createdAt:date(1), tools: [
      { toolId:'sensitive', toolName:'shell', input:'合成不得外露参数', status:'completed' },
    ] },
    { id:'output', role:'assistant', text:'合成结果', createdAt:date(2) },
  ] }
  const invokeDriver = vi.spyOn(service, 'invoke').mockResolvedValueOnce(detail).mockResolvedValueOnce(detail)
  const recent = await invoke('agent_read', { target, limit: 1 }) as {
    rounds: { messages: { content: string }[]; tool_summary?: { total: number; success: number; tools: { name: string; count: number }[] } }[]
    next_cursor: string | null
  }
  expect(recent.rounds).toHaveLength(1)
  expect(recent.rounds[0]!.messages.map(m => m.content)).toEqual(['合成提问', '合成结果'])
  expect(recent.rounds[0]!.tool_summary).toMatchObject({ total: 1, success: 1, tools: [{ name: 'shell', count: 1 }] })
  expect(recent.next_cursor).toBeNull()
  expect(JSON.stringify(recent)).not.toContain('合成不得外露参数')
  expect(gate).toHaveBeenCalledTimes(1)
  gate.mockClear()
  invokeDriver.mockResolvedValueOnce(detail)
  const { writeFile: writeTransfer, mkdir, realpath } = await import('node:fs/promises')
  const { transferRoot } = await import('../../../packages/external-agents/src/server/inbox.js')
  const transferDir = await realpath(root)
  const clientRoot = vi.spyOn(store, 'clientRoot').mockReturnValue(transferDir)
  await writeTransfer(join(root, '资料.md'), '仅供目标读取')
  const send = (items: unknown[]) => call('gugu_call_tool', { tool_name:'agent_send',
    arguments:{target,message:'合成排队',if_busy:'queue',items} })
  for (const item of [{ path: '../越界' }, { path: '/绝对路径' }, { attach_id: 'a'.repeat(32) }, { path: '资料.md', data: '伪造' }])
    expect((await send([item])).result.isError).toBe(true)
  gate.mockResolvedValueOnce(false)
  expect((await send([{ path: '资料.md' }])).result.isError).toBe(true)
  canSend.mockReturnValueOnce(true).mockReturnValueOnce(false)
  expect((await send([{ path:'资料.md' }])).result.structuredContent.code).toBe('source_unavailable')
  canSend.mockReturnValueOnce(false)
  expect((await send([{ path: '资料.md' }])).result.structuredContent.code).toBe('source_unavailable')
  await writeTransfer(join(root, '空.md'), '')
  expect((await send([{ path:'空.md' }])).result.structuredContent).toMatchObject({ code:'file_empty', index:1 })
  const receivedId = 'b'.repeat(32)
  const copies = transferRoot(store, store.get(id))!
  await mkdir(join(copies, receivedId), { recursive: true })
  await writeTransfer(join(copies, receivedId, '收到.md'), '合成回传')
  await expect(tools.readFiles!([{ attach_id: receivedId }], root, new AbortController().signal,
    transferRoot(store, store.get(peer.id)))).rejects.toThrow()
  const validPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')
  const broken = Buffer.from(validPng)
  broken[41] = 0
  broken.writeUInt32BE((await import('node:zlib')).crc32(broken.subarray(37,52)),52)
  await writeTransfer(join(root, '新图.png'), broken)
  const rejected = await send([{ path: '资料.md' }, { path: '新图.png' }])
  expect(rejected.result.structuredContent).toMatchObject({ code: 'invalid_image', index: 2 })
  expect(rejected.result.content[0].text).toContain('[index]2')
  await writeTransfer(join(root, '新图.png'), validPng)
  const local = await host.request<{ id:number }>('agent.sessions.create', { title:'合成接收方' })
  const back = await call('gugu_call_tool', { tool_name: 'agent_send',
    arguments: { target: 'session:' + local.id, message:'回传', if_busy:'queue', items:[{path:'资料.md'}, {path:'新图.png'}] } })
  expect(back.result.isError, back.result.content[0].text).toBe(false)
  const { readFile, readdir } = await import('node:fs/promises')
  const saved = join(root, '.chat_attachments')
  const ids = await readdir(saved)
  const contents = await Promise.all(ids.map(id => readFile(join(saved, id))))
  expect(contents.some(bytes => bytes.equals(validPng))).toBe(true)
  expect(contents.some(bytes => bytes.toString() === '仅供目标读取')).toBe(true)
  expect((await send([{ attach_id:ids[0] }])).result.structuredContent.code).toBe('attachment_unavailable')
  const queued = await send([{ path: '资料.md' }, { attach_id: receivedId }])
  clientRoot.mockRestore()
  expect(JSON.stringify(queued)).not.toContain('仅供目标读取')
  expect(queued.result?.content[0].text).toContain('[dispatch]queued')
  const queuedId=/\[delivery_id\]([a-f0-9-]+)/.exec(queued.result.content[0].text)?.[1]
  expect(queuedId).toBeTruthy()
  expect(await directory.route('agent_read',{session_id:peer.number+2147483647,view:'status',delivery_id:queuedId},'queued'))
    .toMatchObject({snapshot:{status:'queued',delivery_id:queuedId}})
  const withdrawn = await call('gugu_call_tool', { tool_name:'agent_cancel', arguments:{ target, delivery_id:queuedId } })
  expect(withdrawn.result.content[0].text).toContain('[state]removed')
  expect(await directory.route('agent_read',{session_id:peer.number+2147483647,view:'status',delivery_id:queuedId},'removed'))
    .toMatchObject({snapshot:{status:'cancelled'}})
  expect(gate).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.stringContaining('撤回'), 'write', false)
  invokeDriver.mockRestore()
  expect(gate).toHaveBeenCalled()
  gate.mockClear()
  const wake = { targets: [{ target, delivery_id: delivery }] }
  gate.mockResolvedValueOnce(false)
  await expect(invoke('agent_wait', wake)).resolves.toMatchObject({ code: 'denied' })
  expect(store.pendingWaits()).toEqual([])
  await expect(invoke('agent_wait', wake)).resolves.toMatchObject({ state: 'registered' })
  expect(store.pendingWaits()).toHaveLength(1)
  await expect(invoke('agent_wait', wake)).resolves.toMatchObject({ code: 'budget_exhausted' })
  expect(gate).toHaveBeenCalledTimes(2)
  canSend.mockRestore()
  gate.mockClear()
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
  for (const path of ['/etc/example', '../example', 'a/../b', 'https://example.invalid', 'C:\\test', 'a\nb']) {
    const failure = (await media(path)).result
    expect(failure.isError).toBe(true)
    expect(failure.content[0].text).not.toContain(path)
  }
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
  expect((await media('invalid.png')).result.structuredContent.code).toBe('media_unavailable')
  expect((await media('missing.png')).result.structuredContent.code).toBe('file_unavailable')
  if (process.platform !== 'win32') {
    await symlink(join(root, 'test.png'), join(root, 'link.png'))
    expect((await media('link.png')).result.isError).toBe(true)
  }
  const createArgs = { title: '合成 MCP 接管' }
  const list = () => host.request<{ id: number; title: string }[]>('agent.sessions.list')
  gate.mockResolvedValueOnce(false)
  await expect(invoke('agent_create', createArgs)).resolves.toMatchObject({ code: 'denied' })
  expect((await list()).some(row => row.title === createArgs.title)).toBe(false)
  const empty = await invoke('agent_create', createArgs) as { created: boolean; session_id: number }
  expect(empty).toMatchObject({ created: true, session_id: expect.any(Number), agent: { type: 'session', driver: 'gugu' } })
  expect(empty).not.toHaveProperty('first_dispatch')
  await expect(invoke('agent_create', createArgs)).resolves.toMatchObject({ session_id: empty.session_id })
  expect((await list()).filter(row => row.title === createArgs.title)).toMatchObject([{ id: empty.session_id }])
  const batch = { items:[{title:'合成批量甲'}, {title:'合成批量乙'}] }
  gate.mockClear().mockResolvedValueOnce(false)
  const createBatch = () => call('gugu_call_tool', {tool_name:'agent_create', arguments:batch})
  expect((await createBatch()).result.isError).toBe(true)
  expect((await list()).filter(row => row.title.startsWith('合成批量'))).toHaveLength(0)
  expect((await createBatch()).result.isError).toBe(false)
  expect(gate).toHaveBeenCalledTimes(2)
  expect(gate.mock.calls[1]?.slice(-2)).toEqual(['write',false])
  expect((await list()).filter(row => row.title.startsWith('合成批量'))).toHaveLength(2)
  const { createDesktopClient } = await import('../../../packages/cli/src/client/desktop.js')
  const { cliTranslator } = await import('../../../packages/cli/src/locale.js')
  const cliClient = createDesktopClient(String(address.port),token,cliTranslator(undefined))
  expect(await cliClient('agent','POST',{request:batch})).toMatchObject({ok:false})
  expect(await cliClient('agent','POST',{confirmed:true,request:batch})).toMatchObject({ok:true,data:{created_count:2}})
  expect((await list()).filter(row => row.title.startsWith('合成批量'))).toHaveLength(4)
  gate.mockImplementationOnce(async () => { store.setMcp('codex', false); return true })
  expect((await call('gugu_call_tool', get)).result).toMatchObject({isError:true, structuredContent:{code:'access_expired'}})
  expect((await call('gugu_call_tool', input)).result).toMatchObject({isError:true, structuredContent:{code:'access_expired'}})
}, 30000)

it('模型投影保留等待、部分成功与未知状态，不把错误和内部字段重复注入文本', () => {
  const tools = fixture()
  expect(tools.project('agent_send', { dispatch: 'replayed', run_id: undefined }).text)
    .toBe('[tool_result]agent_send · success\n[dispatch]replayed')
  for (const status of ['partial', 'unknown']) {
    const result = tools.project('agent_set', { status, error: '需要核对', _schema_recovery: true })
    expect(result).toEqual({ text: '[tool_result]agent_set · ' + status + '\n[error]需要核对', isError: true })
  }
  expect(tools.project('agent_send', { pending: true, interaction_id: 'private' }))
    .toEqual({ text: '[tool_result]agent_send · waiting', isError: false })
  expect(tools.project('agent_read', { messages: [{ content: '第一行\n第二行' }] }).text)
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
  const host = await CoreHost.launch(process.execPath, fileURLToPath(import.meta.resolve('@gugu/agent-host/desktop/stdio')),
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
  const catalog = tools.catalog(['gugu'], true)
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
  // 危险项在末尾也必须整批强制确认，拒绝后不能先写入前面的便签。
  const beforeMixed = write.mock.calls.length
  write.mockResolvedValueOnce(false)
  await expect(call('canvas_batch', { canvas_id, request_id: 'denied',
    operations: [create, { kind: 'remove_item', item_id: 999 }] })).resolves.toHaveProperty('error')
  expect(write.mock.calls.slice(beforeMixed)).toEqual([[expect.any(String), true]])
  expect(await host.request('mind.canvases.items.list', { canvasId: canvas_id })).toEqual([])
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

it('MCP 撤回按引用展示确认，并将原始版本交给执行端复核', async () => {
  const id = 2
  const runId = crypto.randomUUID()
  const revision = 'a'.repeat(64)
  const request = vi.fn(async (method: string, _params?: unknown): Promise<unknown> => {
    if (method === 'external.read') return { snapshot: { run_id: runId, revision, status: 'queued' } }
    if (method === 'external.inbox') return { ownDispatch: false }
    if (method === 'agent.sessions.cancelRun') return { outcome: 'stale_target' }
    throw new Error('未配置测试入口')
  })
  const unused = async (): Promise<never> => { throw new Error('不应调用') }
  const tools = localTools({ request: <T>(method: string, params?: object) =>
    request(method, params) as Promise<T> }, { resolveRunModelSelection: unused, listForChat: unused }, async () => [])
  const write = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce(true)
  const cancel = () => tools.call('session_control', { action: 'cancel', session_id: id, run_id: runId, revision },
    'cancel', () => {}, { write, settings: unused, detail: unused, root: unused, validateSend: unused },
    { driverId: 'codex', sessionNumber: 2147483649, sessionTitle: '合成外部会话' })
  expect(await cancel()).toMatchObject({ code: 'denied' })
  expect(request.mock.calls.map(([method]) => method)).toEqual(['external.read', 'external.inbox'])
  expect(await cancel()).toMatchObject({ code: 'stale_target' })
  expect(write).toHaveBeenCalledWith(expect.stringContaining('排队投递'), true)
  expect(request.mock.calls.slice(2)).toEqual([
    ['external.read', { name: 'agent_read', args: { session_id: id, view: 'status', run_id: runId } }],
    ['external.inbox', { input: { op:'local_cancel_policy', source:2147483649, target:id, id:runId, queued:true } }],
    ['agent.sessions.cancelRun', { id, runId, revision }],
  ])
  request.mockResolvedValueOnce({ snapshot: { run_id: runId, revision, status: 'queued' } })
  request.mockResolvedValueOnce({ ownDispatch:true })
  request.mockResolvedValueOnce({ outcome: 'removed' })
  expect(await cancel()).toMatchObject({ state: 'removed', status: 'cancelled', delivery_id: runId })
  expect(write).toHaveBeenLastCalledWith(expect.stringContaining('排队投递'), false)
})

it.each(['codex','antigravity','workbuddy','dsh'] as const)('%s 向原 IM 会话回报只提交一次内部投递', async driverId => {
  const request = vi.fn(async () => ({ dispatch: 'reported', tracking: false }))
  const unused = async (): Promise<never> => { throw new Error() }
  const tools = localTools({request}, {resolveRunModelSelection:unused,listForChat:unused}, async () => [])
  const validateSend = vi.fn()
  const send = () => tools.call('agent_send', {session_id:1,message:'合成回报'}, 'key', () => {},
    {validateSend,settings:unused,detail:unused,root:unused},
    {driverId,sessionTitle:'合成会话',sessionNumber:2147483649}, 'source-run')
  expect(await send()).toEqual({dispatch:'reported', tracking:false})
  expect(validateSend).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledExactlyOnceWith('external.inbox', {
    input: expect.objectContaining({op:'local',target:1,message:'合成回报',run:'source-run'}),
  })
})

it('真实 Core 管道传递超帧原图，按预算生成预览且原件可完整领取', async ({ onTestFinished }) => {
  const { mkdtemp, rm, readdir } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { crc32, deflateSync } = await import('node:zlib')
  const { CoreHost } = await import('../src/main/core-host.js')
  const { requestInbox, withTransferTicket } = await import('../src/main/modules/external-agents/transfer-ipc.js')
  const root = await mkdtemp(join(tmpdir(), 'external-preview-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
  const host = await CoreHost.launch(process.execPath, fileURLToPath(import.meta.resolve('@gugu/agent-host/desktop/stdio')),
    join(root, 'core.db'), undefined, undefined, undefined, undefined,
    fileURLToPath(new URL('../.tools/agent/runtime.mjs', import.meta.url)))
  onTestFinished(() => host.close())
  const unused = async (): Promise<never> => { throw new Error('意外调用') }
  const inbox = localTools(host, { resolveRunModelSelection: unused, listForChat: unused }, async () => [], undefined, root).inbox!
  // 合成高熵 RGB 像素，保证图片本身超过 4 MiB，无需网络或用户文件。
  const chunk = (type: string, data: Buffer) => {
    const bytes = Buffer.alloc(data.length + 12)
    bytes.writeUInt32BE(data.length)
    bytes.write(type, 4)
    data.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
    return bytes
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1400)
  header.writeUInt32BE(1100, 4)
  header[8] = 8
  header[9] = 2
  const pixels = Buffer.alloc(4201 * 1100)
  let seed = 71
  for (let i = 0; i < pixels.length; i++) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5
    pixels[i] = i % 4201 === 0 ? 0 : seed & 255
  }
  const raw = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
  expect(raw.length).toBeGreaterThan(4 * 1024 * 1024)
  const files = [{ name: '样例.png', kind: 'image', mime: 'image/png', data: raw.toString('base64') }]
  const source = 2147483648, target = source + 1
  const big = [{ name:'大文件.bin', kind:'file', mime:'application/octet-stream', data:Buffer.alloc(12*1024*1024, 42).toString('base64') }]
  const tracking = { source, target:target+1, run:'原轮', key:'大文件', binding:'scope', origin:{sessionNumber:source} }
  const local = await host.request<{id:number}>('agent.sessions.create', { title:'合成会话' })
  const localOps: unknown[] = []
  const replay = await requestInbox(root, { ...tracking, op:'local', target:local.id, key:'回传',
    driver:'Codex', title:'合成来源', message:'回传测试', queue:true, files }, async frame => {
    localOps.push(frame.op)
    const result = await host.request<Record<string, unknown>>('external.inbox', { input:frame })
    if (frame.op === 'local') throw new Error('模拟本地回执超时')
    return result
  })
  expect(localOps).toEqual(['local','local_receipt'])
  expect(replay).toMatchObject({ dispatch:'replayed', target_session_id:local.id, delivery_id:expect.any(String) })
  const operations: unknown[] = []
  const recovered = await requestInbox(root, { ...tracking, op:'stage', message:'测试', files:big }, async frame => {
    operations.push(frame.op)
    const result = await host.request<Record<string, unknown>>('external.inbox', { input:frame })
    if (frame.op === 'stage') throw new Error('模拟提交后回执丢失')
    return result
  })
  expect(operations).toEqual(['stage','receipt'])
  expect(recovered).toMatchObject({ dispatch:'replayed', original_dispatch:'queued' })
  expect(await inbox({ ...tracking, op:'receipt', run:'其他轮' })).toEqual({})
  const batch = await inbox({ op:'claim', target:tracking.target })
  const originals = batch.messages as { files: typeof big }[]
  expect(originals).toHaveLength(1)
  expect(originals[0]!.files[0]!.data === big[0]!.data).toBe(true)
  const stage = await withTransferTicket(root, files, ticket => inbox({ op: 'stage', files: ticket,
    source, target, run: 'synthetic', key: 'transfer', message: '测试', binding: 'scope', origin: { sessionNumber: source } }))
  expect(stage.dispatch).toBe('queued')
  const claim = await inbox({ op: 'claim', target })
  const [message] = claim.messages as { files: typeof files }[]
  expect(message!.files[0]!.data === files[0]!.data).toBe(true)
  for (const maxBytes of [4194304, 128000]) {
    const preview = await inbox({ op: 'preview', files: message!.files, maxBytes })
    expect(preview.mime).toBe('image/jpeg')
    const bytes = Buffer.from(String(preview.data), 'base64')
    expect(bytes.readUInt16BE()).toBe(0xffd8)
    expect(bytes.length).toBeLessThanOrEqual(maxBytes)
  }
  expect((await readdir(root)).filter(name => name.startsWith('.transfer-'))).toEqual([])
})

it('附件票据仅可由当前工作区消费一次，篡改时不执行收件操作', async ({ onTestFinished }) => {
  const { mkdtemp, rm, readdir, appendFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { serveInbox, withTransferTicket } = await import('../src/main/modules/external-agents/transfer-ipc.js')
  const root = await mkdtemp(join(tmpdir(), 'transfer-owner-'))
  const other = await mkdtemp(join(tmpdir(), 'transfer-other-'))
  for (const dir of [root, other]) onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const handle = vi.fn(async () => ({}))
  await withTransferTicket(root, ['合成附件'], async files => {
    await expect(serveInbox(other, { files }, handle)).rejects.toThrow()
    await serveInbox(root, { files }, handle)
    await expect(serveInbox(root, { files }, handle)).rejects.toThrow()
  })
  await withTransferTicket(root, ['合成附件'], async files => {
    await appendFile(join(root, (await readdir(root))[0]!), 'x')
    await expect(serveInbox(root, { files }, handle)).rejects.toThrow()
  })
  expect(handle).toHaveBeenCalledExactlyOnceWith({ files: ['合成附件'] })
  expect(await readdir(root)).toEqual([])
})
