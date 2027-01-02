import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { test } from 'vitest'
import { sql } from 'kysely'
import { initializeSqlite, openSqliteRuntime } from '../../../src/data/sqlite.js'
import { AgentToolEventDetailsNotFoundError, AgentToolEventSessionNotFoundError, createSqlAgentToolEventDetails } from '@gugu/agent-store/sessions/tool-event-details'

test('正式 SQLite schema 读取归属消息、脱敏及数据库侧字符阈值', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gugu-tool-details-')), path = join(dir, 'data.sqlite')
  try {
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const owner = ownerId.replaceAll('-', '')
      await sql`INSERT INTO agent_sessions(id,user_id,title,title_locked,summary,source,context_epoch,created_at,updated_at) VALUES (1,${owner},'会话',0,'','web',1,'2026-01-01 00:00:00.000000','2026-01-01 00:00:00.000000')`.execute(runtime.db)
      const insert = async (id: number, timeline: string) => sql`INSERT INTO agent_messages(id,session_id,message_seq,role,content,created_at,display_timeline) VALUES (${id},1,${id},'assistant','','2026-01-01 00:00:00.000000',${timeline})`.execute(runtime.db)
      await insert(1, JSON.stringify([{ kind: 'tool', toolInput: { a: 1 }, toolResult: [{ type: 'image', data: 'synthetic' }] }]))
      const read = createSqlAgentToolEventDetails(runtime.db, 'sqlite')
      assert.deepEqual(await read(ownerId, 1, 1, 0), { toolInput: { a: 1 }, toolResult: [{ type: 'text', text: '[图片已查看]' }] })
      await assert.rejects(read(randomUUID(), 1, 1, 0), AgentToolEventSessionNotFoundError)
      await assert.rejects(read(ownerId, 1, 2, 0), AgentToolEventDetailsNotFoundError)
      await assert.rejects(read(ownerId, 1, 1, 1), AgentToolEventDetailsNotFoundError)
      await insert(2, '{bad')
      await assert.rejects(read(ownerId, 1, 2, 0), /格式无效/)
      const prefix = '[{"kind":"tool","toolResult":"', suffix = '"}]'
      await insert(3, prefix + '中'.repeat(1048576 - prefix.length - suffix.length) + suffix)
      assert.equal(((await read(ownerId, 1, 3, 0)).toolResult as string).length, 1048576 - prefix.length - suffix.length)
      await insert(4, prefix + '中'.repeat(1048577 - prefix.length - suffix.length) + suffix)
      await assert.rejects(read(ownerId, 1, 4, 0), AgentToolEventDetailsNotFoundError)
    } finally { await runtime.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('工作区切换校验归属，空闲目标原地切换，自身仅在对应运行结束后切换', async () => {
  const { sessionWorkspaceChange, finishWorkspaceChange, workspaceChangeRejection } = await import('../../../src/sessions/workspace-change.js')
  const dir = mkdtempSync(join(tmpdir(), 'gugu-session-')), path = join(dir, 'data.sqlite')
  try {
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    const { db } = runtime
    try {
      const owner = ownerId.replaceAll('-', '')
      await sql`INSERT INTO agent_sessions(id,user_id,title,title_locked,summary,source,context_epoch,created_at,updated_at)
        VALUES (1,${owner},'会话',0,'','web',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`.execute(db)
      const directory = { id: 'desktop:' + randomUUID(), name: '文档' }
      const input = { request: 'cross', workspace: directory.id, directories: [directory] }
      const read = async () => (await sql<{id: string|null}>`SELECT json_extract(session_context,'$.workspace_binding.directory_id') AS id FROM agent_sessions WHERE id=1`.execute(db)).rows[0]!.id
      await assert.rejects(sessionWorkspaceChange(db, 'sqlite', randomUUID(), 1, input))
      const plan = await sessionWorkspaceChange(db, 'sqlite', ownerId, 1, input)
      assert.equal(await read(), null)
      await assert.rejects(sessionWorkspaceChange(db, 'sqlite', ownerId, 1, { ...input, directories: [], confirmed: plan.version }))
      // 计划后投递进入队列，随后启动。两个阶段均不能把已派发的任务切到另一个目录。
      await sql`INSERT INTO agent_inbox_deliveries
        (session_id,run_id,target_session_id,message_id,target_run_id,dispatch)
        VALUES (1,'source',1,1,'target','queued')`.execute(db)
      const apply = () => sessionWorkspaceChange(db, 'sqlite', ownerId, 1, { ...input, confirmed: plan.version })
      const rejected = await apply().catch(workspaceChangeRejection)
      assert.ok('error' in rejected && rejected.code === 'busy' && !rejected.changed)
      assert.throws(() => workspaceChangeRejection(new Error('通信中断')), /通信中断/)
      await sql`UPDATE agent_inbox_deliveries SET dispatch='started' WHERE target_session_id=1`.execute(db)
      await sql`UPDATE agent_sessions SET active_run_id='target' WHERE id=1`.execute(db)
      await assert.rejects(apply(), { code: 'busy' })
      assert.equal(await read(), null)
      await sql`UPDATE agent_sessions SET active_run_id=NULL WHERE id=1`.execute(db)
      await sessionWorkspaceChange(db, 'sqlite', ownerId, 1, { ...input, confirmed: plan.version })
      assert.equal(await read(), directory.id)
      assert.equal((await sessionWorkspaceChange(db, 'sqlite', ownerId, 1, input)).result.replayed, true)
      await sql`UPDATE agent_sessions SET active_run_id='run' WHERE id=1`.execute(db)
      const reset = { ...input, request: 'reset', workspace: 'personal' }
      await assert.rejects(sessionWorkspaceChange(db, 'sqlite', ownerId, 1, reset))
      const self = { ...reset, selfRun: 'run' }
      const { version } = await sessionWorkspaceChange(db, 'sqlite', ownerId, 1, self)
      await sessionWorkspaceChange(db, 'sqlite', ownerId, 1, { ...self, confirmed: version })
      await assert.rejects(sessionWorkspaceChange(db, 'sqlite', ownerId, 1, { ...self, request: 'again' }))
      await finishWorkspaceChange(db, 'sqlite', owner, 1, 'stale')
      assert.equal(await read(), directory.id)
      await finishWorkspaceChange(db, 'sqlite', owner, 1, 'run')
      assert.equal(await read(), null)
    } finally { await runtime.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('timeline 按 run_id 聚合轮次、生成 tool_summary、降级 agent_activity 并严格分页', async () => {
  const { createSqlAgentSessionDirectoryReader } = await import('@gugu/agent-store/sessions/session-tools')
  const { resolveAgentAction } = await import('@gugu/agent/tools/agents/directory')
  const dir = mkdtempSync(join(tmpdir(), 'gugu-rounds-')), path = join(dir, 'data.sqlite')
  try {
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    const { db } = runtime
    try {
      const owner = ownerId.replaceAll('-', '')
      await sql`INSERT INTO agent_sessions(id,user_id,title,title_locked,summary,source,active_run_id,context_epoch,created_at,updated_at)
        VALUES (1,${owner},'多轮会话',0,'','web','run-active',1,'2026-01-01 00:00:00.000000','2026-01-01 00:00:00.000000')`.execute(db)

      const insertMsg = (id: number, seq: number, role: string, content: string, runId: string | null, roundId: string | null, timeline: string | null = null) =>
        sql`INSERT INTO agent_messages(id,session_id,message_seq,role,content,run_id,round_id,display_timeline,created_at)
          VALUES (${id},1,${seq},${role},${content},${runId},${roundId},${timeline},'2026-01-01 00:00:00.000000')`.execute(db)

      // 孤立的两条 run_id IS NULL 消息必须各自成轮
      await insertMsg(1, 1, 'user', '孤立一', null, null)
      await insertMsg(2, 2, 'assistant', '孤立二', null, null)

      // run-1：display_timeline 含 105 个工具（104 成功 + 1 失败），limit: 2 仍返回完整 2 轮正文
      const manyTools = Array.from({ length: 104 }, (_, i) => ({
        kind: 'tool',
        toolCallId: `ok-${i}`,
        toolName: 'read_file',
        toolStatus: 'success',
        createdAt: '2026-01-01T00:00:01.000Z',
        updatedAt: '2026-01-01T00:00:01.010Z',
        toolDurationMs: 10,
      }))
      manyTools.push({
        kind: 'tool',
        toolCallId: 'err-1',
        toolName: 'shell',
        toolStatus: 'error',
        createdAt: '2026-01-01T00:00:02.000Z',
        updatedAt: '2026-01-01T00:00:02.500Z',
        toolDurationMs: 500,
        toolResult: { code: 'invalid_request', error: '缺少必填参数 command ' + 'x'.repeat(200) },
      } as never)
      await insertMsg(3, 3, 'user', '帮我跑 105 个工具', 'run-1', 'round-1')
      await insertMsg(4, 4, 'assistant', '全部执行完毕', 'run-1', 'round-3', JSON.stringify(manyTools))

      // run-2（终态）：无 display_timeline，回退 agent_activity，残留 running 态投影为 unknown
      await insertMsg(5, 5, 'user', '无 timeline 的终态轮', 'run-2', 'round-1')
      await sql`INSERT INTO agent_activity(session_id,run_id,tool_id,name,state,started,updated,seq)
        VALUES (1,'run-2','t1','shell','success',1000,1200,1),
               (1,'run-2','t2','shell','running',1300,1500,2)`.execute(db)

      // run-active（活跃）：无 display_timeline，回退 agent_activity，running 计入 active
      await insertMsg(6, 6, 'user', '正在跑的一轮', 'run-active', 'round-1')
      await sql`INSERT INTO agent_activity(session_id,run_id,tool_id,name,state,started,updated,seq)
        VALUES (1,'run-active','t3','read_file','running',2000,2100,1)`.execute(db)

      const reader = createSqlAgentSessionDirectoryReader(db, 'sqlite')
      const ac = new AbortController()

      // limit 超过 20 应被 schema 拒绝
      assert.equal(resolveAgentAction('agent_read', { target: 'session:1', limit: 21 }, ['agent_read'], true), null)

      const p1 = await reader.read({ ownerId, sessionId: '1', runId: 'r1' }, { session_id: 1, view: 'timeline', limit: 2 }, ac.signal) as unknown as {
        rounds: Array<{ run_id: string | null; messages: Array<{ content: string }>; tool_summary?: Record<string, unknown> }>
        has_more: boolean
        next_cursor: string | null
      }
      assert.equal(p1.has_more, true)
      assert.equal(p1.rounds.length, 2)
      assert.equal(p1.rounds[0]!.run_id, 'run-2')
      assert.deepEqual(p1.rounds[0]!.tool_summary, {
        total: 2, success: 1, failed: 0, cancelled: 0, active: 0, unknown: 1,
        elapsed_ms: 400, wall_ms: 500,
        started_at: '1970-01-01T00:00:01.000Z', ended_at: '1970-01-01T00:00:01.500Z',
        tools: [{ name: 'shell', count: 2 }],
        failures: [],
        tools_truncated: false,
      })
      assert.equal(p1.rounds[1]!.run_id, 'run-active')
      assert.equal(p1.rounds[1]!.tool_summary?.active, 1)
      assert.equal(p1.rounds[1]!.tool_summary?.unknown, 0)

      const p2 = await reader.read({ ownerId, sessionId: '1', runId: 'r1' }, { session_id: 1, view: 'timeline', limit: 2, cursor: p1.next_cursor! }, ac.signal) as unknown as {
        rounds: Array<{ run_id: string | null; messages: Array<{ content: string }>; tool_summary?: { total: number; success: number; failed: number; failures: Array<Record<string, unknown>>; tools: Array<{ name: string; count: number }> } }>
        has_more: boolean
        next_cursor: string | null
      }
      assert.equal(p2.has_more, true)
      assert.deepEqual(p2.rounds.map(r => r.run_id), [null, 'run-1'])
      assert.deepEqual(p2.rounds[1]!.messages.map(m => m.content), ['帮我跑 105 个工具', '全部执行完毕'])
      const summary = p2.rounds[1]!.tool_summary!
      assert.equal(summary.total, 105)
      assert.equal(summary.success, 104)
      assert.equal(summary.failed, 1)
      assert.equal(summary.failures[0]?.error_code, 'invalid_request')
      assert.equal(Array.from(String(summary.failures[0]?.error_excerpt)).length, 120)

      const p3 = await reader.read({ ownerId, sessionId: '1', runId: 'r1' }, { session_id: 1, view: 'timeline', limit: 2, cursor: p2.next_cursor! }, ac.signal) as unknown as {
        rounds: Array<{ run_id: string | null; messages: Array<{ content: string }> }>
        has_more: boolean
        next_cursor: string | null
      }
      assert.equal(p3.has_more, false)
      assert.equal(p3.next_cursor, null)
      assert.deepEqual(p3.rounds.map(r => r.messages[0]!.content), ['孤立一'])
    } finally { await runtime.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('工具名白名单放行通用分类、拦截 mcp_ 与未知工具；缺测耗时省略而非返回 0', async () => {
  const { publicActivityToolName } = await import('@gugu/agent-store/sessions/activity')
  const { createSqlAgentSessionDirectoryReader } = await import('@gugu/agent-store/sessions/session-tools')
  assert.equal(publicActivityToolName('read_file'), 'read_file')
  assert.equal(publicActivityToolName('execute'), 'execute')
  assert.equal(publicActivityToolName('agent_send'), 'agent_send')
  assert.equal(publicActivityToolName('mcp_private_tool'), 'tool')
  assert.equal(publicActivityToolName('arbitrary_user_string'), 'tool')

  const dir = mkdtempSync(join(tmpdir(), 'gugu-timing-')), path = join(dir, 'data.sqlite')
  try {
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    const { db } = runtime
    try {
      const owner = ownerId.replaceAll('-', '')
      await sql`INSERT INTO agent_sessions(id,user_id,title,title_locked,summary,source,context_epoch,created_at,updated_at)
        VALUES (1,${owner},'耗时测试',0,'','web',1,'2026-01-01 00:00:00.000000','2026-01-01 00:00:00.000000')`.execute(db)
      await sql`INSERT INTO agent_messages(id,session_id,message_seq,role,content,run_id,round_id,display_timeline,created_at)
        VALUES (1,1,1,'user','测缺测','run-missing','round-1',NULL,'2026-01-01 00:00:00.000000')`.execute(db)
      // 单帧写入（started === updated），无显式 durationMs -> 应省略 elapsed_ms/wall_ms
      await sql`INSERT INTO agent_activity(session_id,run_id,tool_id,name,state,started,updated,seq)
        VALUES (1,'run-missing','t1','execute','success',1000,1000,1),
               (1,'run-missing','t2','mcp_hidden','success',1000,1000,2)`.execute(db)

      // 同时间戳但有显式 toolDurationMs -> wall_ms 应纳入 startedMs + duration
      const singleFrameWithDuration = JSON.stringify([{
        kind: 'tool', toolCallId: 'c1', toolName: 'read_file', toolStatus: 'success',
        createdAt: '2026-01-01T00:00:01.000Z', updatedAt: '2026-01-01T00:00:01.000Z', toolDurationMs: 132557,
      }])
      await sql`INSERT INTO agent_messages(id,session_id,message_seq,role,content,run_id,round_id,display_timeline,created_at)
        VALUES (2,1,2,'assistant','完成','run-wall','round-1',${singleFrameWithDuration},'2026-01-01 00:00:01.000000')`.execute(db)

      const reader = createSqlAgentSessionDirectoryReader(db, 'sqlite')
      const res = await reader.read({ ownerId, sessionId: '1', runId: 'r1' },
        { session_id: 1, view: 'timeline', limit: 5 }, new AbortController().signal) as unknown as {
        rounds: Array<{ run_id: string; tool_summary?: Record<string, unknown> }>
      }
      const missing = res.rounds.find(r => r.run_id === 'run-missing')!.tool_summary!
      assert.equal('elapsed_ms' in missing, false)
      assert.equal('wall_ms' in missing, false)
      assert.deepEqual(missing.tools, [{ name: 'execute', count: 1 }, { name: 'tool', count: 1 }])

      const wall = res.rounds.find(r => r.run_id === 'run-wall')!.tool_summary!
      assert.equal(wall.elapsed_ms, 132557)
      assert.equal(wall.wall_ms, 132557)
      assert.deepEqual(wall.tools, [{ name: 'read_file', count: 1 }])
    } finally { await runtime.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
