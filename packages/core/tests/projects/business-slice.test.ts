import { describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { Kysely, SqliteDialect } from 'kysely'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Database as CoreDatabase } from '../../src/data/schema.js'
import { SqlDataRuntime } from '../../src/data/runtime.js'
import { createCoreProjectSlicePort } from '../../src/projects/business-slice.js'

const OWNER_A = '11111111-1111-4111-8111-111111111111'
const OWNER_B = '22222222-2222-4222-8222-222222222222'

async function createSqliteHarness() {
  const dir = await mkdtemp(join(tmpdir(), 'gugu-slice-'))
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
  const ownerAHex = OWNER_A.replaceAll('-', '')
  const ownerBHex = OWNER_B.replaceAll('-', '')
  sqlite.prepare(`
    INSERT INTO projects (user_id, name, status, color, progress, stages_json, current_stage, version, archived, created_at, updated_at)
    VALUES (?, '小北插画项目', 'active', 'blue', 0, ?, 'stage-1', 1, 0, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z')
  `).run(ownerAHex, JSON.stringify([{ key: 'stage-1', label: '线稿', todos: [] }]))
  sqlite.prepare(`
    INSERT INTO projects (user_id, name, status, color, progress, stages_json, current_stage, version, archived, created_at, updated_at)
    VALUES (?, '他人项目', 'active', 'green', 0, ?, 'stage-1', 1, 0, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z')
  `).run(ownerBHex, JSON.stringify([{ key: 'stage-1', label: '策划', todos: [] }]))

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

describe('Core 项目读写与新增待办垂直切片（真实 SQLite + core_operation_receipts）', () => {
  it('覆盖 owner 隔离、事务收据幂等重放、参数冲突与旧代次拒绝', async () => {
    const h = await createSqliteHarness()
    let minGeneration = 1
    try {
      const port = createCoreProjectSlicePort(h.runtime, {
        currentGeneration: async () => minGeneration,
      })
      const ctxA = { ownerId: OWNER_A, sessionId: '1', runId: 'run-a', generation: 2, scopes: ['projects:read', 'projects:write'] }

      const listed = await port.listProjects(ctxA, { archived: false })
      expect(listed.ok).toBe(true)
      if (listed.ok) {
        expect(listed.value.projects.map(p => p.name)).toEqual(['小北插画项目'])
      }

      const forbidden = await port.addProjectTodo(ctxA, { projectId: 2, stageIndex: 0, text: '越权待办' }, { operationId: '33333333-3333-4333-8333-333333333301' })
      expect(forbidden.ok).toBe(false)
      if (!forbidden.ok) expect(forbidden.error.code).toBe('not_found')

      const added = await port.addProjectTodo(
        ctxA,
        { projectId: 1, stageIndex: 0, text: '导出分层 PSD', expectedVersion: 1 },
        { operationId: '33333333-3333-4333-8333-333333333302' },
      )
      expect(added.ok).toBe(true)
      if (added.ok) {
        expect(added.replayed).toBe(false)
        expect(added.value.projectVersion).toBe(2)
      }

      // 重复相同 operationId 与相同参数，必须返回原收据且只写一条待办
      const replayed = await port.addProjectTodo(
        ctxA,
        { projectId: 1, stageIndex: 0, text: '导出分层 PSD', expectedVersion: 1 },
        { operationId: '33333333-3333-4333-8333-333333333302' },
      )
      expect(replayed.ok).toBe(true)
      if (replayed.ok) {
        expect(replayed.replayed).toBe(true)
        expect(replayed.value.todoId).toBe(added.ok ? added.value.todoId : '')
      }

      const row = h.sqlite.prepare('SELECT stages_json, version FROM projects WHERE id = 1').get() as { stages_json: string; version: number }
      const stages = JSON.parse(row.stages_json) as Array<{ todos: Array<{ text: string }> }>
      expect(row.version).toBe(2)
      expect(stages[0]!.todos).toHaveLength(1)
      expect(stages[0]!.todos[0]!.text).toBe('导出分层 PSD')

      // 相同 operationId 但参数不同 → conflict
      const conflict = await port.addProjectTodo(
        ctxA,
        { projectId: 1, stageIndex: 0, text: '篡改内容', expectedVersion: 1 },
        { operationId: '33333333-3333-4333-8333-333333333302' },
      )
      expect(conflict.ok).toBe(false)
      if (!conflict.ok) expect(conflict.error.code).toBe('conflict')

      // 旧代次 → stale_generation
      minGeneration = 3
      const stale = await port.addProjectTodo(
        ctxA,
        { projectId: 1, stageIndex: 0, text: '过期请求' },
        { operationId: '33333333-3333-4333-8333-333333333303' },
      )
      expect(stale.ok).toBe(false)
      if (!stale.ok) expect(stale.error.code).toBe('stale_generation')
    } finally {
      await h.dispose()
    }
  })

  it('MIG-011: 支持 get/create/update/archive/delete 并校验确认回执与乐观锁版本', async () => {
    const h = await createSqliteHarness()
    try {
      const port = createCoreProjectSlicePort(h.runtime)
      const ctxA = { ownerId: OWNER_A, sessionId: '1', runId: 'run-a', generation: 1, scopes: ['projects:read', 'projects:write'] }

      const created = await port.createProject!(
        ctxA,
        { name: '新项目', status: 'pending', color: 'blue' },
        { operationId: '44444444-4444-4444-8444-444444444401' },
      )
      expect(created.ok).toBe(true)
      if (!created.ok) return
      const pid = created.value.projectId

      const detail = await port.getProject!(ctxA, { projectId: pid })
      expect(detail.ok).toBe(true)
      if (detail.ok) expect(detail.value.name).toBe('新项目')

      const badVersion = await port.updateProject!(
        ctxA,
        { projectId: pid, name: '旧版本更新', expectedVersion: 99 },
        { operationId: '44444444-4444-4444-8444-444444444402' },
      )
      expect(badVersion.ok).toBe(false)
      if (!badVersion.ok) expect(badVersion.error.code).toBe('conflict')

      const updated = await port.updateProject!(
        ctxA,
        { projectId: pid, name: '已改名', expectedVersion: created.value.version },
        { operationId: '44444444-4444-4444-8444-444444444403' },
      )
      expect(updated.ok).toBe(true)
      if (!updated.ok) return

      const archived = await port.archiveProject!(
        ctxA,
        { projectId: pid, archived: true, expectedVersion: updated.value.version },
        { operationId: '44444444-4444-4444-8444-444444444404' },
      )
      expect(archived.ok).toBe(true)
      if (!archived.ok) return

      const unconfirmed = await port.deleteProject!(
        ctxA,
        { projectId: pid, expectedVersion: archived.value.version },
        { operationId: '44444444-4444-4444-8444-444444444405', confirmationReceiptId: '' },
      )
      expect(unconfirmed.ok).toBe(false)
      if (!unconfirmed.ok) expect(unconfirmed.error.code).toBe('forbidden')

      const deleted = await port.deleteProject!(
        ctxA,
        { projectId: pid, expectedVersion: archived.value.version },
        { operationId: '44444444-4444-4444-8444-444444444406', confirmationReceiptId: 'confirm-receipt-1' },
      )
      expect(deleted.ok).toBe(true)
      if (deleted.ok) expect(deleted.value.canRestore).toBe(true)

      const afterDelete = await port.getProject!(ctxA, { projectId: pid })
      expect(afterDelete.ok).toBe(false)
    } finally {
      await h.dispose()
    }
  })
})
