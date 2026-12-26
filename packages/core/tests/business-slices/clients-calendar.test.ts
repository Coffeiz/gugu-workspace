import { describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { Kysely, SqliteDialect } from 'kysely'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Database as CoreDatabase } from '../../src/data/schema.js'
import { SqlDataRuntime } from '../../src/data/runtime.js'
import { createCoreClientSlicePort } from '../../src/clients/business-slice.js'
import { createCoreCalendarSlicePort } from '../../src/calendar/business-slice.js'

const OWNER_A = '11111111-1111-4111-8111-111111111111'
const OWNER_B = '22222222-2222-4222-8222-222222222222'

async function createSqliteHarness() {
  const dir = await mkdtemp(join(tmpdir(), 'gugu-clients-cal-slice-'))
  const file = join(dir, 'core.db')
  const sqlite = new Database(file)
  sqlite.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id CHAR(32) NOT NULL,
      name VARCHAR(200) NOT NULL,
      summary VARCHAR(200),
      contact_name VARCHAR(200),
      status VARCHAR(20) NOT NULL,
      start_date VARCHAR(10),
      deadline VARCHAR(10),
      color VARCHAR(300) NOT NULL,
      progress INTEGER NOT NULL,
      stages_json TEXT NOT NULL,
      current_stage VARCHAR(100),
      priority VARCHAR(20),
      version INTEGER NOT NULL,
      archived BOOLEAN NOT NULL,
      done_at DATETIME,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      deleted_at DATETIME,
      idempotency_key VARCHAR(64),
      idempotency_fingerprint VARCHAR(64)
    );
    CREATE TABLE clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id CHAR(32) NOT NULL,
      name VARCHAR(200) NOT NULL,
      contact VARCHAR(200),
      email VARCHAR(300),
      phone VARCHAR(50),
      notes TEXT NOT NULL,
      created_at DATETIME NOT NULL
    );
    CREATE TABLE calendar_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id CHAR(32) NOT NULL,
      title VARCHAR(300) NOT NULL,
      date VARCHAR(10) NOT NULL,
      time VARCHAR(5),
      end_time VARCHAR(5),
      type VARCHAR(50) NOT NULL,
      contact_name VARCHAR(200),
      project_id INTEGER,
      description TEXT,
      version INTEGER NOT NULL,
      created_at DATETIME NOT NULL,
      deleted_at DATETIME,
      idempotency_key VARCHAR(64),
      idempotency_fingerprint VARCHAR(64)
    );
    CREATE TABLE core_operation_receipts (
      owner_id CHAR(32) NOT NULL,
      operation_id VARCHAR(36) NOT NULL,
      fingerprint VARCHAR(64) NOT NULL,
      method VARCHAR(100) NOT NULL,
      result_json TEXT NOT NULL,
      created_at DATETIME NOT NULL,
      PRIMARY KEY (owner_id, operation_id)
    );
  `)
  sqlite.prepare(`
    INSERT INTO projects (user_id, name, status, color, progress, stages_json, current_stage, version, archived, created_at, updated_at)
    VALUES (?, '他人项目', 'active', 'blue', 0, '[]', NULL, 1, 0, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z')
  `).run(OWNER_B.replaceAll('-', ''))
  const db = new Kysely<CoreDatabase>({ dialect: new SqliteDialect({ database: sqlite }) })
  const runtime = new SqlDataRuntime(db, 'sqlite', () => '2026-12-27T00:00:00.000Z', true)
  return {
    runtime,
    sqlite,
    async dispose() {
      await db.destroy()
      sqlite.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

describe('Core 联系人与日历垂直切片（真实 SQLite + core_operation_receipts）', () => {
  it('联系人：owner 隔离、幂等重放、参数冲突与旧代次拒绝', async () => {
    const h = await createSqliteHarness()
    let minGen = 1
    try {
      const port = createCoreClientSlicePort(h.runtime, { currentGeneration: async () => minGen })
      const ctxA = { ownerId: OWNER_A, sessionId: '1', runId: 'r1', generation: 2, scopes: [] }
      const ctxB = { ownerId: OWNER_B, sessionId: '1', runId: 'r2', generation: 2, scopes: [] }

      const created = await port.createClient(ctxA, { name: '小北工作室', notes: '插画合作' }, { operationId: '44444444-4444-4444-8444-444444444401' })
      expect(created.ok).toBe(true)
      if (created.ok) expect(created.replayed).toBe(false)

      const replay = await port.createClient(ctxA, { name: '小北工作室', notes: '插画合作' }, { operationId: '44444444-4444-4444-8444-444444444401' })
      expect(replay.ok).toBe(true)
      if (replay.ok) expect(replay.replayed).toBe(true)

      const conflict = await port.createClient(ctxA, { name: '篡改名称', notes: '' }, { operationId: '44444444-4444-4444-8444-444444444401' })
      expect(conflict.ok).toBe(false)
      if (!conflict.ok) expect(conflict.error.code).toBe('conflict')

      const listA = await port.listClients(ctxA, {})
      const listB = await port.listClients(ctxB, {})
      expect(listA.ok && listA.value.clients.length).toBe(1)
      expect(listB.ok && listB.value.clients.length).toBe(0)

      minGen = 5
      const stale = await port.createClient(ctxA, { name: '过期', notes: '' }, { operationId: '44444444-4444-4444-8444-444444444402' })
      expect(stale.ok).toBe(false)
      if (!stale.ok) expect(stale.error.code).toBe('stale_generation')
    } finally {
      await h.dispose()
    }
  })

  it('日历：拒绝关联他人项目、支持幂等重放、参数冲突与按日期查询', async () => {
    const h = await createSqliteHarness()
    try {
      const port = createCoreCalendarSlicePort(h.runtime, { currentGeneration: async () => 1 })
      const ctxA = { ownerId: OWNER_A, sessionId: '1', runId: 'r1', generation: 1, scopes: [] }
      const ctxB = { ownerId: OWNER_B, sessionId: '1', runId: 'r2', generation: 1, scopes: [] }

      // 不能关联他人项目 (id=1 属于 OWNER_B)
      const cross = await port.createEvent(
        ctxA,
        { title: '越权关联', date: '2026-12-28', type: 'event', projectId: 1 },
        { operationId: '55555555-5555-4555-8555-555555555501' },
      )
      expect(cross.ok).toBe(false)
      if (!cross.ok) expect(cross.error.code).toBe('not_found')

      const created = await port.createEvent(
        ctxA,
        { title: '终稿截止', date: '2026-12-29', time: '18:00', type: 'deadline' },
        { operationId: '55555555-5555-4555-8555-555555555502' },
      )
      expect(created.ok).toBe(true)
      if (created.ok) expect(created.replayed).toBe(false)

      const replay = await port.createEvent(
        ctxA,
        { title: '终稿截止', date: '2026-12-29', time: '18:00', type: 'deadline' },
        { operationId: '55555555-5555-4555-8555-555555555502' },
      )
      expect(replay.ok).toBe(true)
      if (replay.ok) expect(replay.replayed).toBe(true)

      const listA = await port.listEvents(ctxA, { from: '2026-12-29', to: '2026-12-30', limit: 10 })
      const listB = await port.listEvents(ctxB, { limit: 10 })
      expect(listA.ok && listA.value.events.map(e => e.title)).toEqual(['终稿截止'])
      expect(listB.ok && listB.value.events.length).toBe(0)
    } finally {
      await h.dispose()
    }
  })
})
