import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Kysely, PostgresDialect, sql } from 'kysely'
import { Pool } from 'pg'
import { tablesSql } from '@gugu/core/data'
import { createSessionRagSource, createSqlRagRebuildWorker, enqueueMissingAgentRagBaselines } from '@gugu/core/agent/rag'
import { enqueueCalendarRagIndex } from '@gugu/core/calendar'
import { enqueueMindRagIndex } from '@gugu/core/host/mind'
import { createProjectPostCommitPublisher } from '../../../src/modules/projects/update.js'
import { withPostgresTransaction } from '../../../src/adapters/database/postgres-transaction.js'
import { enqueuePostgresAgentRagRebuild } from '../../../src/modules/agent/rag/jobs.js'

const databaseUrl = process.env.GUGU_WEBUI_TEST_DATABASE_URL
const schema = `gugu_conversation_rag_${randomUUID().replaceAll('-', '')}`
let admin: Pool | undefined
let pool: Pool | undefined

after(async () => {
  await pool?.end()
  if (admin) await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined)
  await admin?.end()
})

test('conversation writes coalesce into an owner-wide rebuild and fence an earlier lease', {
  skip: !databaseUrl && '需要显式 GUGU_WEBUI_TEST_DATABASE_URL 运行隔离 PostgreSQL 队列回归',
}, async () => {
  admin = new Pool({ connectionString: databaseUrl, max: 1 })
  await admin.query(`CREATE SCHEMA "${schema}"`)
  pool = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 2 })
  await pool.query(`CREATE TABLE rag_index_jobs (
    id bigserial PRIMARY KEY, user_id uuid NOT NULL, source_type text NOT NULL, source_id text NOT NULL,
    version text NOT NULL, operation text NOT NULL, status text NOT NULL, generation integer NOT NULL,
    completed_generation integer NOT NULL, attempts integer NOT NULL, next_attempt_at timestamptz,
    lease_until timestamptz, last_started_at timestamptz, last_succeeded_at timestamptz,
    last_error_code text, pending_source_ids json NOT NULL, created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL, UNIQUE(user_id, source_type)
  )`)

  const ownerId = randomUUID()
  await withPostgresTransaction(pool, client => enqueuePostgresAgentRagRebuild(client, ownerId, 'conversation'))
  await pool.query(`UPDATE rag_index_jobs SET status='running', generation=2, pending_source_ids='["old-message"]',
    lease_until=CURRENT_TIMESTAMP + interval '1 minute' WHERE user_id=$1 AND source_type='conversation'`, [ownerId])
  await withPostgresTransaction(pool, client => enqueuePostgresAgentRagRebuild(client, ownerId, 'conversation'))

  const row = await pool.query<{ source_id: string; operation: string; generation: number; status: string; lease_until: Date | null; pending_source_ids: string[] }>(
    `SELECT source_id,operation,generation,status,lease_until,pending_source_ids FROM rag_index_jobs WHERE user_id=$1 AND source_type='conversation'`, [ownerId])
  assert.deepEqual(row.rows[0], {
    source_id: '', operation: 'refresh', generation: 3, status: 'queued', lease_until: null, pending_source_ids: [],
  })
})

test('conversation RAG enqueue rolls back with the history transaction', {
  skip: !databaseUrl && '需要显式 GUGU_WEBUI_TEST_DATABASE_URL 运行隔离 PostgreSQL 事务回归',
}, async () => {
  assert.ok(pool)
  const ownerId = randomUUID()
  await assert.rejects(withPostgresTransaction(pool, async client => {
    await enqueuePostgresAgentRagRebuild(client, ownerId, 'conversation')
    throw new Error('synthetic transaction failure')
  }), /synthetic transaction failure/u)
  const row = await pool.query(`SELECT 1 FROM rag_index_jobs WHERE user_id=$1 AND source_type='conversation'`, [ownerId])
  assert.equal(row.rowCount, 0)
})

test('RAG 启动扫描等待未提交的增量任务，冲突后继续建立其他来源基线', {
  skip: !databaseUrl && '需要显式 GUGU_WEBUI_TEST_DATABASE_URL 运行隔离 PostgreSQL 并发回归',
}, async () => {
  assert.ok(pool)
  const owner = randomUUID()
  await pool.query('CREATE TABLE users (id uuid PRIMARY KEY)')
  await pool.query(tablesSql('postgres').ragIndexEntries)
  await pool.query('INSERT INTO users VALUES ($1)', [owner])
  const scanPool = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}`, max: 1 })
  const db = new Kysely({ dialect: new PostgresDialect({ pool: scanPool }) })
  const producer = await pool.connect()
  let scan: Promise<number> | undefined
  try {
    const { rows: [reader] } = await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(db)
    const { rows: [writer] } = await producer.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    await producer.query('BEGIN')
    await enqueuePostgresAgentRagRebuild(producer, owner, 'conversation')
    await producer.query("UPDATE rag_index_jobs SET source_id='71', pending_source_ids='[\"71\"]', generation=3 WHERE user_id=$1", [owner])
    scan = enqueueMissingAgentRagBaselines(db, 'postgres', ['conversation', 'calendar'])
    void scan.catch(() => undefined)
    const deadline = Date.now() + 5_000
    while (true) {
      const { rows: [lock] } = await producer.query<{ blocked: boolean }>(
        'SELECT $1::integer = ANY(pg_blocking_pids($2)) AS blocked', [writer!.pid, reader!.pid],
      )
      if (lock!.blocked) break
      assert.ok(Date.now() < deadline, '启动扫描应已通过缺失检查并等待相同唯一键')
      await delay(20)
    }
    await producer.query('COMMIT')
    assert.equal(await scan, 1)
    const { rows } = await producer.query('SELECT source_type, source_id, pending_source_ids, generation FROM rag_index_jobs WHERE user_id=$1 ORDER BY source_type', [owner])
    assert.deepEqual(rows, [
      { source_type: 'calendar', source_id: '', pending_source_ids: [], generation: 1 },
      { source_type: 'conversation', source_id: '71', pending_source_ids: ['71'], generation: 3 },
    ])
  } finally {
    await producer.query('ROLLBACK').finally(() => producer.release())
    await scan?.catch(() => undefined)
    await db.destroy()
  }
})

test('日历、笔记和项目的增量写入保留待执行的全来源重建', {
  skip: !databaseUrl && '需要隔离 PostgreSQL',
}, async () => {
  assert.ok(pool)
  const owner = randomUUID()
  await pool.query('CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY)')
  await pool.query(tablesSql('postgres').ragIndexEntries)
  await pool.query('INSERT INTO users VALUES ($1)', [owner])
  const jobPool = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}` })
  const db = new Kysely({ dialect: new PostgresDialect({ pool: jobPool }) })
  try {
    await enqueueMissingAgentRagBaselines(db, 'postgres', ['calendar', 'note', 'project'])
    const failures: string[] = []
    const publishProject = createProjectPostCommitPublisher(jobPool, {
      async bumpContextRevision() {},
      async publishResourceChanged() {},
    }, (operation, code) => failures.push(`${operation}: ${code}`))
    const update = async () => {
      await db.transaction().execute(async tx => {
        await enqueueCalendarRagIndex(tx, 'postgres', owner, '71', sql`CURRENT_TIMESTAMP`)
        await enqueueMindRagIndex(tx, 'postgres', owner, 'note', '72', '2026-11-15 00:00:00', 'update')
      })
      await publishProject({ userId: owner, resource: 'projects', entityId: 73, operation: 'update', origin: null })
      assert.deepEqual(failures, [])
    }
    const jobs = () => pool!.query('SELECT source_type, source_id, pending_source_ids, generation, lease_until FROM rag_index_jobs WHERE user_id=$1 ORDER BY source_type', [owner])
    await pool.query("UPDATE rag_index_jobs SET status='running', lease_until=CURRENT_TIMESTAMP + interval '1 minute' WHERE user_id=$1", [owner])
    await update()
    assert.deepEqual((await jobs()).rows, ['calendar', 'note', 'project'].map(source_type => ({
      source_type, source_id: '', pending_source_ids: [], generation: 2, lease_until: null,
    })))
    await pool.query("UPDATE rag_index_jobs SET status='ready', completed_generation=generation WHERE user_id=$1", [owner])
    await update()
    assert.deepEqual((await jobs()).rows, ['calendar', 'note', 'project'].map((source_type, index) => ({
      source_type, source_id: String(71 + index), pending_source_ids: [String(71 + index)], generation: 3, lease_until: null,
    })))
  } finally {
    await db.destroy()
  }
})

test('会话增量合并保留最低水位和其他会话，时间变化不重写历史，压缩撤回旧行', {
  skip: !databaseUrl && '需要隔离 PostgreSQL',
}, async () => {
  const isolated = 'session_delta_' + randomUUID().replaceAll('-', '')
  const root = new Pool({ connectionString: databaseUrl })
  const local = new Pool({ connectionString: databaseUrl, options: `-c search_path=${isolated}` })
  const db = new Kysely({ dialect: new PostgresDialect({ pool: local }) })
  try {
    await root.query(`CREATE SCHEMA "${isolated}"`)
    await local.query(tablesSql('postgres').ragIndexEntries)
    await local.query(tablesSql('postgres').ragJobs)
    await local.query(`CREATE TABLE agent_sessions (id bigint PRIMARY KEY, user_id uuid, title text, summary text,
      source text, bot_id text, chat_id text, chat_type text, updated_at timestamptz DEFAULT now(), baseline_message_seq bigint DEFAULT 0);
      CREATE TABLE agent_messages (id bigint PRIMARY KEY, session_id bigint, message_seq bigint, role text,
      history_anchor_seq bigint, content text, created_at timestamptz DEFAULT now(), sent_at timestamptz DEFAULT now())`)
    const owner = randomUUID()
    await local.query('INSERT INTO agent_sessions(id,user_id) VALUES (1,$1),(2,$1),(3,$2)', [owner, randomUUID()])
    await local.query(`INSERT INTO agent_messages(id,session_id,message_seq,role,content)
      VALUES (11,1,1,'user','第一段'),(12,1,2,'assistant','第二段'),(21,2,1,'user','另一条'),(31,3,1,'user','其他账号')`)
    const enqueue = (sessionId: number, previousBaseline = 0) => withPostgresTransaction(local, client =>
      enqueuePostgresAgentRagRebuild(client, owner, 'conversation', { sessionId, previousBaseline }))
    const work = createSqlRagRebuildWorker(db, 'postgres', { conversation: createSessionRagSource(db, 'postgres') })
    const rows = () => local.query('SELECT source_id,indexed_at FROM knowledge_index_entries WHERE deleted_at IS NULL ORDER BY source_id')
    await enqueue(1)
    await enqueue(2)
    assert.equal(await work(), 'ready')
    const initial = (await rows()).rows
    assert.deepEqual(initial.map(r => r.source_id), ['11', '12', '21'])
    await local.query('UPDATE agent_sessions SET updated_at=now() WHERE id=1')
    await Promise.all([enqueue(1), enqueue(2)])
    assert.equal(await work(), 'ready')
    assert.equal(await work(), 'idle')
    assert.deepEqual((await rows()).rows, initial)
    await local.query("UPDATE agent_messages SET content='两会话同时更新' WHERE id IN (12,21)")
    await Promise.all([enqueue(2),enqueue(1)])
    assert.equal(await work(), 'ready')
    assert.equal(await work(), 'idle')
    assert.deepEqual((await local.query("SELECT source_id FROM knowledge_index_entries WHERE deleted_at IS NULL AND content LIKE '%两会话同时更新%' ORDER BY source_id")).rows.map(row=>row.source_id), ['12','21'])
    await local.query('UPDATE agent_sessions SET baseline_message_seq=1 WHERE id=1')
    await enqueue(1, 0)
    await enqueue(1, 1)
    assert.equal(await work(), 'ready')
    assert.equal(await work(), 'idle')
    assert.deepEqual((await rows()).rows.map(r => r.source_id), ['12', '21'])
  } finally {
    await db.destroy()
    await root.query(`DROP SCHEMA IF EXISTS "${isolated}" CASCADE`)
    await root.end()
  }
})
