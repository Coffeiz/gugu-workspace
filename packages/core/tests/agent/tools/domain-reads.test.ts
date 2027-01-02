import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql, Kysely, SqliteDialect } from 'kysely'
import Database from 'better-sqlite3'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { dataContext } from '../../../src/contracts/index.js'
import { initializeSqlite, openSqliteRuntime } from '@gugu/core/host/worker-data'
import type { SqlDataRuntime } from '@gugu/core/host/worker-data'
import { createAgentCalendarReader } from '../../../src/calendar/application/event-read.js'
import { createKyselyCalendarAgentReadPort } from '../../../src/calendar/read-store.js'
import { createAgentWorkspaceQueries } from '../../../src/workspaces/workspace-list.js'
import { createKyselyAgentWorkspaceReader } from '../../../src/workspaces/workspace-list-store.js'
import { createListEventsTool } from '../../../src/calendar/agent-tools.js'
import { createWorkspaceReadTools } from '../../../src/workspaces/agent-tools.js'
import { createToolRegistry } from '@gugu/agent/tools/registry'
import { collect, fixture } from '../run/fixtures.js'

let folder: string, core: SqlDataRuntime, owner: string, other: string, allowed: boolean
let registry: ReturnType<typeof createToolRegistry>
let workspaceDb: Kysely<any>
let calendar: ReturnType<typeof createKyselyCalendarAgentReadPort>
const identity = () => ({ ownerId: owner, sessionId: '1', runId: 'reads' })
const scope = () => ({ identity: identity(), roundId: '1', signal: new AbortController().signal, resolution: null, execute: async () => { throw new Error('不执行宿主进程') } })
const dispatch = (name: string, input: unknown = {}) => registry.tools.dispatch({ id: name, name, input }, scope())
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'gugu-agent-domain-'))
  const filename = join(folder, 'core.db'); await initializeSqlite(filename)
  const opened = await openSqliteRuntime(filename); core = opened.runtime; owner = opened.ownerId; other = randomUUID(); allowed = true
  // 工作区暂未纳入正式SQLite schema；用显式合同表验证真实查询，不假称已安装升级器。
  workspaceDb = new Kysely({ dialect: new SqliteDialect({ database: new Database(':memory:') }) })
  await sql`CREATE TABLE projects(id INTEGER PRIMARY KEY,user_id TEXT,name TEXT)`.execute(workspaceDb)
  await sql`CREATE TABLE workspace_directories(id INTEGER PRIMARY KEY,user_id TEXT,name TEXT)`.execute(workspaceDb)
  await sql`CREATE TABLE workspaces(id INTEGER PRIMARY KEY,user_id TEXT,name TEXT,kind TEXT,is_default INTEGER,project_id INTEGER,directory_id INTEGER,updated_at TEXT)`.execute(workspaceDb)
  await sql`CREATE TABLE agent_sessions(id INTEGER PRIMARY KEY,user_id TEXT,workspace_id INTEGER)`.execute(workspaceDb)
  const own = owner.replaceAll('-', ''), foreign = other.replaceAll('-', '')
  await core.transaction(dataContext(owner), async data => {
    await data.projects.create({ name: '项目甲', status: 'active' }); await data.projects.create({ name: '项目乙', status: 'done' })
    await data.projects.create({ name: '归档项目', archived: true }); await data.clients.create({ name: '联系人', notes: '' })
  })
  await core.transaction(dataContext(other), data => data.projects.create({ name: '他人项目' }))
  await sql`INSERT INTO projects VALUES(1,${own},'项目甲'),(4,${foreign},'他人项目')`.execute(workspaceDb)
  await sql`INSERT INTO workspace_directories VALUES(7,${own},'自有顶层目录')`.execute(workspaceDb)
  await sql`INSERT INTO workspaces VALUES
    (1,${own},'项目绑定','project',0,1,NULL,'2026-11-01'),
    (2,${own},'顶层目录绑定','directory',1,NULL,7,'2026-11-01'),
    (3,${own},'错误关联','folder',0,NULL,NULL,'2026-10-01'),
    (4,${foreign},'他人声明','folder',0,NULL,NULL,'2026-11-01')`.execute(workspaceDb)
  await sql`INSERT INTO agent_sessions VALUES(1,${own},2),(2,${own},2),(3,${foreign},2)`.execute(workspaceDb)
  for (const [id, user, date, type, deleted] of [[1,own,'2026-11-15','event',null],[2,own,'2026-11-16','deadline',null],
    [3,foreign,'2026-11-15','event',null],[4,own,'2026-11-15','event','2026-11-01'],[5,own,'2030-01-01','event',null]] as const)
    await sql`INSERT INTO calendar_events(id,user_id,title,date,time,type,version,created_at,deleted_at) VALUES(${id},${user},${'活动'+id},${date},'09:00',${type},1,'2026-11-01',${deleted})`.execute(core.db)
  for (const [id, user, lead, start, channels, targets] of [[1,own,15,null,'web,qq','{"qq":{"chat_type":"group"}}'],
    [2,own,null,'2026-11-15 00:59:30.000000','qq',null],[3,own,null,'2026-11-15 00:58:30.000000','web',null],
    [4,own,null,'2026-11-15 00:59:29.999999','web',null],[5,foreign,99,null,'web',null]] as const)
    await sql`INSERT INTO scheduled_tasks(id,user_id,event_id,reminder_lead_minutes,name,payload,cron,schedule_kind,start_at,channels,enabled,delivery_targets,created_at,updated_at)
      VALUES(${id},${user},1,${lead},'提醒','正文',${'@once:synthetic-'+id},'once',${start},${channels},0,${targets},'2026-11-01','2026-11-01')`.execute(core.db)
  calendar = createKyselyCalendarAgentReadPort(core.db, 'sqlite')
  registry = createToolRegistry({ groups: [
    { id: 'calendar', name: '日历', tools: [createListEventsTool(createAgentCalendarReader(calendar))] },
    { id: 'workspaces', name: '工作区', tools: createWorkspaceReadTools(createAgentWorkspaceQueries(createKyselyAgentWorkspaceReader(workspaceDb, 'sqlite'))) },
  ], authorize: async () => allowed })
})
afterEach(async () => { await workspaceDb?.destroy(); await core?.close(); if (folder) await rm(folder, { recursive: true, force: true }) })

it('日历范围/type/limit与提醒聚合按owner隔离，保留停用提醒、QQ投递及half-even微秒边界', async () => {
  const before = await sql`SELECT * FROM scheduled_tasks ORDER BY id`.execute(core.db)
  const result = await dispatch('list_events', { from: '2026-11-15', to: '2026-11-15', type: '' })
  expect(result).toMatchObject({ successful: true, mutated: false, value: [{ id: 1, title: '活动1', reminders: [
    { lead_minutes: 15, channels: ['web','qq'], enabled: false, delivery_mode: 'current_group' },
    { lead_minutes: 0, channels: ['qq'], enabled: false, delivery_mode: 'owner_private' },
    { lead_minutes: 2 }, { lead_minutes: 1 },
  ] }] })
  expect(await dispatch('list_events', { type: 'deadline' })).toMatchObject({ value: [{ id: 2 }] })
  expect(await dispatch('list_events', { from: '2027-01-01', to: '2026-01-01' })).toMatchObject({ value: [] })
  expect(await dispatch('list_events', { limit: 0 })).toMatchObject({ value: [] })
  expect(await dispatch('list_events', { limit: '\u001c０_１ ' })).toMatchObject({ value: [{id:1}] })
  expect(await dispatch('list_events', { limit: '1__0' })).toMatchObject({successful:false})
  await sql`UPDATE calendar_events SET time='9:0' WHERE id=1`.execute(core.db)
  expect(await dispatch('list_events', {limit:1})).toMatchObject({value:[{time:'9:0',reminders:[{lead_minutes:15},{lead_minutes:0},{lead_minutes:2},{lead_minutes:1}]}]})
  expect(await dispatch('list_events', { from: 'wrong' })).toMatchObject({ successful: false })
  expect(await sql`SELECT * FROM scheduled_tasks ORDER BY id`.execute(core.db)).toEqual(before)
})

it('工作区同时间按ID倒序，关联名称与会话计数不跨owner，ID命名空间明确', async () => {
  expect(await dispatch('list_workspaces')).toMatchObject({ value: [
    { workspace_id: 2, directory_id: 7, directory_name: '自有顶层目录', bound_session_count: 2 },
    { workspace_id: 1, project_name: '项目甲' },
  ] })
  expect(await dispatch('get_workspace', { workspace_id: 2 })).toMatchObject({ value: { workspace_id: 2, directory_id: 7 } })
  expect(await dispatch('get_workspace', { workspace_id: 7 })).toMatchObject({ successful: false, value: { error: '工作区不存在；workspace_id 不是 directory_id、project_id' } })
  expect(await dispatch('get_workspace', { workspace_id: 4 })).toMatchObject({ successful: false })
  expect(await dispatch('list_workspaces', { owner_id: other })).toMatchObject({ successful: false })
})

it('撤权/组禁用/前后取消拒绝发布，缺表错误脱敏；只读工具不产生收据', async () => {
  await registry.capabilities(identity()); allowed = false
  expect(await dispatch('list_events')).toMatchObject({ successful: false, executed: false }); allowed = true
  registry.configure({ groups: { workspaces: false } })
  expect(await dispatch('list_workspaces')).toMatchObject({ successful: false, executed: false })
  const controller = new AbortController(); controller.abort()
  await expect(registry.tools.dispatch({ id:'pre',name:'list_events',input:{} }, { ...scope(), signal: controller.signal })).rejects.toThrow()
  const after = new AbortController(), read = calendar.list.bind(calendar)
  vi.spyOn(calendar,'list').mockImplementationOnce(async (...args) => { const result = await read(...args); after.abort(); return result })
  await expect(registry.tools.dispatch({ id:'during',name:'list_events',input:{} }, { ...scope(), signal: after.signal })).rejects.toThrow()
  expect((await sql<{ n:number }>`SELECT count(*) AS n FROM core_operation_receipts`.execute(core.db)).rows[0]!.n).toBe(0)
  await sql`DROP TABLE calendar_events`.execute(core.db)
  const failed = await dispatch('list_events')
  expect(failed).toMatchObject({ successful:false,value:{error:'工具执行失败'} })
  expect(JSON.stringify(failed)).not.toMatch(/SELECT|no such table/)
})

it('三个工具经过实际Agent循环和SQLite，结果进入Provider续轮而不泄露外部资源', async () => {
  const calls = [{id:'events',name:'list_events',input:{type:'deadline'}},{id:'workspace',name:'get_workspace',input:{workspace_id:2}},
    {id:'all',name:'list_workspaces',input:{}}]
  const f = fixture([[{type:'complete',text:'',calls}],[{type:'complete',text:'已读取',calls:[]}]])
  f.ports.tools=registry.tools
  f.ports.context.afterTool=async(context,_call,result)=>[...context,result.kind==='completed'?JSON.stringify(result.value):'unknown']
  expect((await collect(f.harness.start(identity()))).state.status).toBe('completed')
  const wire=vi.mocked(f.ports.provider.stream).mock.calls[1]![0].context.join('\n')
  expect(wire).toContain('自有顶层目录'); expect(wire).toContain('活动2')
  expect(wire).not.toContain('他人声明');expect(wire).not.toContain('他人文件夹')
})

it('外部索引先按同一账号与条件检索再限制条数，丢弃任务指令、提醒和画布数据', async () => {
  const { readExternalTool } = await import('@gugu/agent-host/desktop/external-read')
  const read = (name: string, args = {}) => readExternalTool(core, owner, { name, args }, scope().signal)
  await core.transaction(dataContext(owner), async data => {
    for (let n = 0; n < 55; n++) await data.projects.create({ name: '新增' + n })
  })
  const end = { has_more: false, next_offset: null }
  expect(await read('list_projects', { query: '新增' })).toMatchObject({ total: 55, has_more: true, next_offset: 50 })
  expect(await read('list_projects', { query: '新增', offset: 50 })).toMatchObject({ ...end, total: 55, items: Array(5).fill(expect.any(Object)) })
  expect(await read('list_projects', { query: '项目' })).toMatchObject({ ...end, total: 2, items: [{ name: '项目乙' }, { name: '项目甲' }] })
  expect(await read('list_projects', { query: '项目', status: 'active' })).toEqual({ ...end, total: 1, items: [{
    id: expect.any(Number), name: '项目甲', status: 'active', stages_done: expect.any(Number), stages_total: expect.any(Number),
  }] })
  await expect(read('list_projects', { archived: true })).rejects.toThrow()
  await expect(read('list_projects', { ownerId: other })).rejects.toThrow()
  const range = { from: '2026-11-15', to: '2026-11-16' }
  const events = await read('list_events', range)
  if (!events || !('items' in events)) throw new Error('缺少日程分页')
  expect(events.items).toHaveLength(2)
  expect(await dispatch('list_events', range)).toMatchObject({ value: events.items })
  expect(await read('list_events', { ...range, limit: 1 })).toMatchObject({ has_more: true, next_offset: 1 })
  expect(await read('list_events', { ...range, limit: 1, offset: 1 })).toMatchObject({ ...end, items: [{ id: 2 }] })
  expect(await read('list_events', { ...range, query: '活动2', limit: 1 })).toEqual({ ...end, items: [
    { id: 2, title: '活动2', date: '2026-11-16', time: '09:00', end_time: null },
  ] })
  const key = owner.replaceAll('-', '')
  for (const id of [1, 2]) await sql`INSERT INTO mind_maps(id,user_id,title,data_json,created_at,updated_at)
    VALUES(${id},${key},'同名','{"private":true}','2026-11-01 00:00:00.000000','2026-11-01 00:00:00.000000')`.execute(core.db)
  expect(await read('canvas_list', { query: '同名' })).toEqual({ ...end, total: 2, canvases: [
    { canvas_id: 2, title: '同名' }, { canvas_id: 1, title: '同名' },
  ] })
  for (let i = 0; i < 60; i++) await sql`INSERT INTO scheduled_tasks(user_id,name,payload,cron,schedule_kind,channels,enabled,created_at,updated_at)
    VALUES(${key},${i ? '无关' : '目标'},'内部指令','0 0 * * *','cron','web',1,'2026-11-01 00:00:00.000000','2026-11-01 00:00:00.000000')`.execute(core.db)
  expect(await read('list_scheduled_tasks', { query: '目标' })).toEqual({ ...end, total: 1, items: [
    { id: expect.any(Number), name: '目标', when: expect.any(String), schedule_status: 'active' },
  ] })
  expect(await read('list_scheduled_tasks', { query: '提醒' })).toEqual({ ...end, total: 0, items: [] })
  const [task] = await core.db.selectFrom('scheduled_tasks').select('id').where('name', '=', '目标').execute()
  const detail = await read('get_scheduled_task', { task_id: Number(task!.id) })
  expect(detail).toMatchObject({ name: '目标', enabled: true, schedule_status: 'active', cron: '0 0 * * *' })
  expect(JSON.stringify(detail)).not.toContain('内部指令')
  const canvas = await read('canvas_get', { canvas_id: 1 })
  expect(canvas).toEqual({ canvas: { canvas_id: 1, title: '同名' }, nodes: [], relations: [],
    relation_count: 0, pagination: { limit: 20, offset: 0, total: 0, next_offset: null } })
  const [project] = await core.transaction(dataContext(owner), data => data.projects.list(false))
  const projectDetail = await read('get_project', { project_id: project!.id })
  expect(projectDetail).toMatchObject({ name: project!.name, stages: expect.any(Array) })
  expect(projectDetail).not.toHaveProperty('contact_id')
  for (const [name, args] of Object.entries({ get_project: { project_id: project!.id },
    canvas_get: { canvas_id: 1 }, get_scheduled_task: { task_id: Number(task!.id) } })) {
    expect(await readExternalTool(core, other, { name, args }, scope().signal)).toHaveProperty('error')
  }
})

it('MCP 与内置会话共享消息序列、来源与截断，排除 IM、摘要及其他账号', async () => {
  const { readExternalTool } = await import('@gugu/agent-host/desktop/external-read')
  const { createSqlAgentSessionDirectoryReader } = await import('@gugu/agent-store/sessions/session-tools')
  const read = (name: string, args = {}) => readExternalTool(core, owner, { name, args }, scope().signal)
  const key = owner.replaceAll('-', '')
  for (const id of [1, 2]) await sql`INSERT INTO agent_sessions(id,user_id,title,source,summary,title_locked,context_epoch,last_message_seq,created_at,updated_at)
    VALUES(${id},${key},'测试','web','私有摘要',0,0,8,'2026-11-01 00:00:00.000000','2026-11-01 00:00:00.000000')`.execute(core.db)
  await sql`INSERT INTO desktop_im_sessions(owner_id,platform,connection_id,session_id) VALUES(${key},'qq','example',2)`.execute(core.db)
  const content = JSON.stringify([{ type: 'agent-message', from_session_id: 7, from_session_title: '来源', from_agent: 'Codex' }])
  await sql`INSERT INTO agent_messages(id,session_id,message_seq,role,content,content_json,created_at)
    VALUES(21,1,5,'user',${'😀'.repeat(1201)},${content},'2026-11-01 00:00:00.000000'),(25,1,8,'assistant','完成',NULL,'2026-11-02')`.execute(core.db)
  const sessions = await read('agent_list')
  expect(sessions).toMatchObject([{ session_id: 1 }])
  expect(JSON.stringify(sessions)).not.toContain('私有摘要')
  expect(await readExternalTool(core, owner, { name: 'session_target', args: 2 }, scope().signal)).toBeNull()
  expect(await readExternalTool(core, owner, { name: 'session_target', args: 1 }, scope().signal)).toMatchObject({ session_id: 1 })
  expect(await read('agent_read', { session_id: 2 })).toHaveProperty('error')
  expect(await readExternalTool(core, other, { name: 'agent_read', args: { session_id: 1 } }, scope().signal)).toHaveProperty('error')
  const args = { session_id: 1, before_seq: 8, limit: 1 }
  const result = await read('agent_read', args)
  expect(result).toMatchObject({ messages: [{ message_id: 21, seq: 5, received_from_session_id: 7,
    received_from_session_title: '来源', received_from_agent: 'Codex', content: '😀'.repeat(1200) }], has_more: false })
  expect(result).not.toBeNull()
  if (result === null) throw new Error('会话读取返回空结果')
  // reader 已把 platform 迁移为 driver，除该字段外应与 agent_read 返回一致
  const { platform: legacyPlatform, ...expected } = result as Record<string, unknown> & { platform?: string }
  expect(await createSqlAgentSessionDirectoryReader(core.db, 'sqlite').read(identity(), args, scope().signal))
    .toMatchObject({ ...expected, driver: legacyPlatform })
})
