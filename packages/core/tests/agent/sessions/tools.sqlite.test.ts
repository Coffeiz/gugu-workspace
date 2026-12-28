import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { test } from 'vitest'
import { sql } from 'kysely'
import { initializeSqlite, openSqliteRuntime } from '../../../src/data/sqlite.js'
import { AgentToolEventDetailsNotFoundError, AgentToolEventSessionNotFoundError, createSqlAgentToolEventDetails } from '../../../src/sessions/tool-event-details.js'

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
      await sql`INSERT INTO agent_session_send_receipts
        (session_id,run_id,round_id,tool_call_id,target_session_id,message_id,target_run_id,dispatch)
        VALUES (1,'source','round','send',1,1,'target','queued')`.execute(db)
      const apply = () => sessionWorkspaceChange(db, 'sqlite', ownerId, 1, { ...input, confirmed: plan.version })
      const rejected = await apply().catch(workspaceChangeRejection)
      assert.ok('error' in rejected && rejected.code === 'busy' && !rejected.changed)
      assert.throws(() => workspaceChangeRejection(new Error('通信中断')), /通信中断/)
      await sql`UPDATE agent_session_send_receipts SET dispatch='started' WHERE target_session_id=1`.execute(db)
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
