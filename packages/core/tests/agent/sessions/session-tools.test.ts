import { describeSessionSendTarget, parseSessionSendInput } from '@gugu/agent/tools/sessions/directory'
import { currentRunQuery } from '@gugu/agent/context/assemble'
import { Kysely, SqliteDialect } from 'kysely'
import SQLite from 'better-sqlite3'
import { expect, it } from 'vitest'
import { createSqlAgentSessionDirectoryReader, projectSessionMessageContent } from '@gugu/agent-store/sessions/session-tools'

it('按 owner 与阶段过滤，并按可展示消息探测分页', async () => {
  const owner = '11111111-1111-4111-8111-111111111111'
  const identity = { ownerId: owner, sessionId: '1', runId: 'synthetic' }
  const signal = new AbortController().signal
  const sqlite = new SQLite(':memory:')
  const db = new Kysely({ dialect: new SqliteDialect({ database: sqlite }) })
  try {
    sqlite.exec(`
      CREATE TABLE agent_sessions (id INTEGER PRIMARY KEY, user_id TEXT, title TEXT, source TEXT, summary TEXT, updated_at TEXT);
      CREATE TABLE agent_inbox_deliveries (target_session_id INTEGER, target_run_id TEXT, session_id INTEGER);
      CREATE TABLE desktop_im_sessions (owner_id TEXT, session_id INTEGER, platform TEXT);
      CREATE TABLE agent_messages (id INTEGER, session_id INTEGER, message_seq INTEGER, role TEXT, content TEXT, content_json TEXT, created_at TEXT, sent_at TEXT, canonical_batch_id TEXT);
      INSERT INTO agent_sessions VALUES
        (1, '${owner.replaceAll('-', '')}', '本人', NULL, NULL, '2026-01-01'),
        (2, '${owner.replaceAll('-', '')}', '较新', 'qq', NULL, '2026-01-02'),
        (3, 'another', '其他', 'web', NULL, '2026-01-03'),
        (4, '${owner.replaceAll('-', '')}', '子会话', 'subagent', NULL, '2026-01-04');
    `)
    const insert = sqlite.prepare("INSERT INTO agent_messages VALUES (?, 1, ?, 'user', ?, NULL, '2026-01-01', NULL, NULL)")
    for (let i = 1; i <= 210; i++) insert.run(i, i, i === 1 ? '更早 命中' : i === 207 ? '普通' : i === 210 ? '最近 命中' : '')
    const reader = createSqlAgentSessionDirectoryReader(db, 'sqlite', async (ids, _owner, queued) => {
      if (ids.includes(2)) queued?.set(2, 1)
      return new Map([[1, 'waiting_confirmation'], [2, 'running']])
    })
    sqlite.prepare("INSERT INTO agent_sessions VALUES (5, ?, '桌面 IM', 'web', NULL, '2026-01-05')").run(owner.replaceAll('-', ''))
    sqlite.prepare('INSERT INTO desktop_im_sessions VALUES (?, 5, ?)').run(owner.replaceAll('-', ''), 'wechat')
    sqlite.exec("ALTER TABLE agent_sessions ADD COLUMN session_context TEXT; ALTER TABLE agent_sessions ADD COLUMN chat_type TEXT")
    sqlite.exec(`
      ALTER TABLE agent_sessions ADD COLUMN model_id TEXT;
      ALTER TABLE agent_sessions ADD COLUMN active_run_id TEXT;
      CREATE TABLE agent_interaction_bindings (user_id TEXT, session_id INTEGER, run_id TEXT, prompt_id INTEGER);
      CREATE TABLE interaction_prompts (id INTEGER, user_id TEXT, session_id INTEGER, status TEXT, kind TEXT, schema_json TEXT);
    `)
    const {compileLogicalMigrations}=await import('../../../../database/src/migrations/plan.js')
    const {sessionModelPreferences}=await import('../../../../database/src/migrations/0090_session_model_preferences.js')
    for(const item of compileLogicalMigrations('sqlite',[sessionModelPreferences])[0]!.statements)sqlite.exec(item.sql)
    const {sessionSettings}=await import('../../../src/sessions/model-settings.js')
    const settings=(input:Parameters<typeof sessionSettings>[4])=>sessionSettings(db,'sqlite',owner,1,input)
    await expect(settings({})).resolves.toMatchObject({version:0,preferences:{}})
    await expect(settings({modelId:'one',version:0,importOnly:true,effort:'high'})).resolves.toMatchObject({version:1})
    await expect(settings({modelId:'two',version:0})).rejects.toThrow()
    await expect(settings({modelId:'two',version:1,requestId:'once'})).resolves.toMatchObject({version:2})
    await expect(settings({modelId:'two',version:1,requestId:'once'})).resolves.toMatchObject({replayed:true,version:2})
    await expect(settings({modelId:'one'})).resolves.toMatchObject({preferences:{one:'high'}})
    await expect(reader.list(identity,{driver:'gugu',query:'本人',limit:5},signal)).resolves.toMatchObject([{driver:'gugu',model_id:'one',reasoning_effort:'high'}])
    await expect(settings({modelId:'one',effort:'default'})).resolves.toMatchObject({version:4})
    await expect(settings({modelId:'one',effort:'high',importOnly:true})).resolves.toEqual({modelId:'one',version:4,preferences:{}})
    // 工具执行成功后还要写入严格 JSON 快照，缺省的模型与档位不能携带 undefined。
    const sessions = await reader.list(identity, { driver: 'gugu', limit: 6 }, signal)
    const detail = await reader.read(identity, { session_id: 1, limit: 2 }, signal)
    expect(sessions).toHaveLength(3)
    expect({ sessions, detail }).toStrictEqual(JSON.parse(JSON.stringify({ sessions, detail })))
    await expect(sessionSettings(db,'sqlite',owner,3,{modelId:'one'})).rejects.toThrow()
    await expect(reader.target?.(identity, 5, signal)).resolves.toMatchObject({ session_id: 5 })
    sqlite.exec("UPDATE agent_sessions SET chat_type='group' WHERE id=5")
    await expect(reader.target?.(identity, 1, signal)).resolves.toMatchObject({ session_id: 1 })
    await expect(reader.target?.(identity, 5, signal)).resolves.toMatchObject({session_id:5})
    await expect(reader.rejectionReason?.(identity, 5)).resolves.toBeNull()
    sqlite.exec("DELETE FROM desktop_im_sessions WHERE session_id=5")
    await expect(reader.target?.(identity, 5, signal)).resolves.toBeNull()
    await expect(reader.rejectionReason?.(identity, 5)).resolves.toBeTruthy()
    await expect(reader.rejectionReason?.(identity, 3)).resolves.toBeNull()
    await expect(reader.target?.(identity, 999, signal)).resolves.toBeNull()
    // 转发深度不限制，也不禁止向唤醒本次运行的来源会话回发（PRD-AGENT-9 §1.3）。
    sqlite.exec("INSERT INTO agent_inbox_deliveries VALUES (5,'delivered',1)")
    await expect(reader.target?.({ ...identity, sessionId: '5', runId: 'delivered' }, 1, signal))
      .resolves.toMatchObject({ session_id: 1 })
    for (const id of [2, 3, 4, 5]) await expect(reader.target?.(identity, id, signal)).resolves.toBeNull()
    await expect(reader.list(identity, { status: 'queued', limit: 5 }, signal))
      .resolves.toMatchObject([{ session_id: 2, execution_phase: 'running', queued_count: 1 }])
    await expect(reader.list(identity, { status: 'waiting_confirmation', limit: 1 }, signal))
      .resolves.toMatchObject([{ session_id: 1, execution_phase: 'waiting_confirmation' }])
    await expect(reader.list(identity, { source: 'qq', limit: 10 }, signal)).resolves.toMatchObject([{ session_id: 2 }])
    await expect(reader.read(identity, { session_id: 3, limit: 1 }, signal)).resolves.toBeNull()
    await expect(reader.read(identity, { session_id: 1, limit: 2 }, signal))
      .resolves.toMatchObject({ execution_phase: 'waiting_confirmation', has_more: true, messages: [{ seq: 207 }, { seq: 210 }] })
    await expect(reader.read(identity, { session_id: 1, before_seq: 207, limit: 1 }, signal))
      .resolves.toMatchObject({ has_more: false, messages: [{ seq: 1 }] })
    await expect(reader.read(identity, { session_id: 1, after_seq: 1, limit: 1 }, signal))
      .resolves.toMatchObject({ has_more: true, messages: [{ seq: 207 }] })
    await expect(reader.read(identity, { session_id: 1, around_message_id: 207, limit: 1 }, signal))
      .resolves.toMatchObject({ has_more: true, messages: [{ seq: 207 }] })
    await expect(reader.read(identity, { session_id: 1, query: '最近', limit: 1 }, signal))
      .resolves.toMatchObject({ has_more: false, messages: [{ seq: 210 }] })
    await expect(reader.read(identity, { session_id: 1, query: '命中', limit: 1 }, signal))
      .resolves.toMatchObject({ has_more: true, messages: [{ seq: 210 }] })
  } finally { await db.destroy() }
})

it('带结构的用户正文不依赖来源字段，未知结构不作为历史正文返回', () => {
  const project = (content_json: unknown) => projectSessionMessageContent({ role: 'user', content: '', content_json })
  expect(project([{ type: 'text', text: '普通用户正文' }])).toMatchObject({ text: '普通用户正文', fromSessionId: null, forwardable: true })
  expect(project([{ type: 'agent-message', from_session_id: 2, sent_at: '2026-01-01' }, { type: 'text', text: '转交' }]))
    .toMatchObject({ text: '转交', fromSessionId: 2, sentAt: '2026-01-01', forwardable: true })
  expect(project([{ type: 'text', text: '正文' }, { type: 'unknown' }]).forwardable).toBe(false)
  expect(project('无效 JSON').forwardable).toBe(false)
})

it('当前轮检索区分咕咕转交资料与普通用户输入', () => {
  expect(currentRunQuery({ currentUser: { message: { role: 'user', content: [
    { type: 'agent-message', from_session_id: 2 }, { type: 'text', text: '检查项目' },
  ] } } })).toBe('另一会话转交的任务资料：检查项目')
  expect(currentRunQuery({ currentUser: { message: { role: 'user', content: '检查项目' } } })).toBe('检查项目')
})

it.each(['choice', 'question', 'confirm'])('桌面 %s 交互从过期到持久结算都投影为空闲', async kind => {
  const { createSqliteAgentExecutionPhaseReader } = await import('../../../src/sessions/desktop.js')
  const { conversationMessageOrigin } = await import('../../../../database/src/migrations/0079_conversation_message_origin.js')
  const sqlite = new SQLite(':memory:')
  const db = new Kysely<import('../../../src/data/schema.js').Database>({ dialect: new SqliteDialect({ database: sqlite }) })
  try {
    sqlite.exec(`CREATE TABLE agent_sessions(id integer,user_id text,active_run_id text);
      CREATE TABLE conversation_messages(id integer);
      CREATE TABLE agent_run_controls(user_id text,session_id integer,run_id text,cancel_requested integer);
      CREATE TABLE agent_inbox_deliveries(target_session_id integer,dispatch text);
      CREATE TABLE agent_run_checkpoints(user_id text,session_id integer,run_id text,status text,updated_at_ms integer);
      CREATE TABLE agent_interaction_bindings(user_id text,session_id integer,run_id text,prompt_id integer);
      CREATE TABLE interaction_prompts(id integer,user_id text,session_id integer,status text,expires_at text,kind text);
      INSERT INTO agent_sessions VALUES (1,'11111111111141118111111111111111','r');
      INSERT INTO agent_interaction_bindings VALUES ('11111111111141118111111111111111',1,'r',1);
      INSERT INTO agent_run_checkpoints VALUES ('11111111111141118111111111111111',1,'r','waiting',1);
      INSERT INTO interaction_prompts VALUES (1,'11111111111141118111111111111111',1,'active','2999-01-01','${kind}');`)
    for (const migration of conversationMessageOrigin.build(db)) await db.executeQuery(migration.compile())
    expect(sqlite.pragma('table_info(conversation_messages)')).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'origin' })]))
    const read = createSqliteAgentExecutionPhaseReader(db)
    const owner = '11111111-1111-4111-8111-111111111111'
    expect((await read([1], owner)).get(1)).toBe('waiting_confirmation')
    expect((await read([1], '22222222-2222-4222-8222-222222222222')).size).toBe(0)
    sqlite.exec("UPDATE interaction_prompts SET expires_at='2000-01-01'")
    sqlite.exec("INSERT INTO agent_inbox_deliveries VALUES (1,'queued'),(1,'started'),(1,'queued')")
    const queued = new Map<number, number>()
    expect((await read([1], owner, queued)).get(1)).toBe('idle')
    expect(queued.get(1)).toBe(2)
    sqlite.exec("UPDATE interaction_prompts SET status='expired'; UPDATE agent_sessions SET active_run_id=NULL")
    expect((await read([1], owner)).get(1)).toBe('idle')
    sqlite.exec("UPDATE agent_run_checkpoints SET status='failed'; DELETE FROM agent_inbox_deliveries")
    expect((await read([1], owner)).get(1)).toBe('idle')
    sqlite.exec("INSERT INTO agent_inbox_deliveries VALUES (1,'queued')")
    expect((await read([1], owner)).get(1)).toBe('queued')
    sqlite.exec("UPDATE agent_sessions SET active_run_id='next'")
    expect((await read([1], owner)).get(1)).toBe('running')
  } finally { await db.destroy() }
})


it('从原始发送入参重建确认摘要，字符串 ID 与数字 ID 的摘要一致', () => {
  const target = { session_id: 516, title: '合成接收方', source: null }
  const parsed = parseSessionSendInput({ session_id: '516', message: ' 合成正文 ' })
  expect(parsed).toMatchObject({ success: true, data: { session_id: 516, message: '合成正文' } })
  if (!parsed.success) throw new Error('字符串会话 ID 未通过校验')
  expect(describeSessionSendTarget(parsed.data, target)).toEqual(
    describeSessionSendTarget({ session_id: 516, message: '合成正文' }, target),
  )
  expect(parseSessionSendInput({session_id:'2147483648',message:'合成正文'}).success).toBe(true)
  for (const session_id of ['', '0', '1e3', '0x204', '9007199254740992'])
    expect(parseSessionSendInput({ session_id, message: '合成正文' }).success).toBe(false)
})
