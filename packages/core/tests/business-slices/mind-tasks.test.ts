import { describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { Kysely, SqliteDialect } from 'kysely'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Database as CoreDatabase } from '../../src/data/schema.js'
import { SqlDataRuntime } from '../../src/data/runtime.js'
import { createCoreCanvasSlicePort, createCoreNoteSlicePort } from '../../src/mind/business-slice.js'
import { createCoreScheduledTaskSlicePort } from '../../src/tasks/business-slice.js'

const OWNER_A = '11111111-1111-4111-8111-111111111111'
const OWNER_B = '22222222-2222-4222-8222-222222222222'

async function createSqliteHarness() {
  const dir = await mkdtemp(join(tmpdir(), 'gugu-mind-tasks-slice-'))
  const file = join(dir, 'core.db')
  const sqlite = new Database(file)
  sqlite.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id CHAR(32) NOT NULL, name VARCHAR(200) NOT NULL,
      summary VARCHAR(200), contact_name VARCHAR(200), status VARCHAR(20) NOT NULL, start_date VARCHAR(10),
      deadline VARCHAR(10), color VARCHAR(300) NOT NULL, progress INTEGER NOT NULL, stages_json TEXT NOT NULL,
      current_stage VARCHAR(100), priority VARCHAR(20), version INTEGER NOT NULL, archived BOOLEAN NOT NULL,
      done_at DATETIME, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, deleted_at DATETIME,
      idempotency_key VARCHAR(64), idempotency_fingerprint VARCHAR(64)
    );
    CREATE TABLE mind_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id CHAR(32) NOT NULL, kind VARCHAR(20) NOT NULL,
      title VARCHAR(300), content_md TEXT NOT NULL, content_plain TEXT NOT NULL, color VARCHAR(300),
      ref_type VARCHAR(20), ref_id INTEGER, ref_snapshot TEXT, origin VARCHAR(10) NOT NULL,
      indexed_at DATETIME, indexed_hash VARCHAR(64), version INTEGER NOT NULL,
      captured_at DATETIME NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, deleted_at DATETIME
    );
    CREATE TABLE mind_maps (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id CHAR(32) NOT NULL, title VARCHAR(300) NOT NULL,
      project_id INTEGER, data_json TEXT NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, deleted_at DATETIME
    );
    CREATE TABLE scheduled_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id CHAR(32), event_id INTEGER, reminder_lead_minutes INTEGER,
      workspace_id INTEGER, filesystem_authorization_grant_id INTEGER, name VARCHAR(100) NOT NULL,
      payload TEXT NOT NULL, cron VARCHAR(60) NOT NULL, schedule_kind VARCHAR(16) NOT NULL DEFAULT 'cron',
      interval_minutes INTEGER, start_at DATETIME, end_at DATETIME, channels VARCHAR(40) NOT NULL,
      enabled BOOLEAN NOT NULL, delivery_targets TEXT, authorized_tools TEXT NOT NULL DEFAULT '[]',
      email_attachment_file_paths TEXT NOT NULL DEFAULT '[]', last_run_at DATETIME, last_run_failed BOOLEAN,
      created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL, execution_mode TEXT NOT NULL DEFAULT 'reminder'
    );
    CREATE TABLE core_operation_receipts (
      owner_id CHAR(32) NOT NULL, operation_id VARCHAR(36) NOT NULL, fingerprint VARCHAR(64) NOT NULL,
      method VARCHAR(100) NOT NULL, result_json TEXT NOT NULL, created_at DATETIME NOT NULL,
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
    async dispose() {
      await db.destroy()
      sqlite.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

describe('Core 笔记、画布与定时任务垂直切片（真实 SQLite + core_operation_receipts）', () => {
  it('覆盖笔记检索/创建、画布跨 owner 校验、定时任务创建与幂等重放', async () => {
    const h = await createSqliteHarness()
    try {
      const ctxA = { ownerId: OWNER_A, sessionId: '1', runId: 'r1', generation: 1, scopes: [] }
      const ctxB = { ownerId: OWNER_B, sessionId: '1', runId: 'r2', generation: 1, scopes: [] }

      const notes = createCoreNoteSlicePort(h.runtime, { currentGeneration: async () => 1 })
      const note = await notes.createNote(ctxA, { title: '分镜笔记', contentMd: '# 第16镜\n确认眼神光' }, { operationId: '66666666-6666-4666-8666-666666666601' })
      expect(note.ok && note.replayed).toBe(false)
      const noteReplay = await notes.createNote(ctxA, { title: '分镜笔记', contentMd: '# 第16镜\n确认眼神光' }, { operationId: '66666666-6666-4666-8666-666666666601' })
      expect(noteReplay.ok && noteReplay.replayed).toBe(true)
      const foundA = await notes.searchNotes(ctxA, { query: '眼神光', limit: 10 })
      const foundB = await notes.searchNotes(ctxB, { query: '眼神光', limit: 10 })
      expect(foundA.ok && foundA.value.notes.length).toBe(1)
      expect(foundB.ok && foundB.value.notes.length).toBe(0)

      const canvas = createCoreCanvasSlicePort(h.runtime, { currentGeneration: async () => 1 })
      const crossCanvas = await canvas.createCanvas(ctxA, { title: '越权画布', projectId: 1 }, { operationId: '66666666-6666-4666-8666-666666666602' })
      expect(crossCanvas.ok).toBe(false)
      if (!crossCanvas.ok) expect(crossCanvas.error.code).toBe('not_found')
      const okCanvas = await canvas.createCanvas(ctxA, { title: '设定板' }, { operationId: '66666666-6666-4666-8666-666666666603' })
      expect(okCanvas.ok && okCanvas.replayed).toBe(false)
      const listCanvasA = await canvas.listCanvases(ctxA, {})
      const listCanvasB = await canvas.listCanvases(ctxB, {})
      expect(listCanvasA.ok && listCanvasA.value.canvases.map(c => c.title)).toEqual(['设定板'])
      expect(listCanvasB.ok && listCanvasB.value.canvases.length).toBe(0)

      const tasks = createCoreScheduledTaskSlicePort(h.runtime, { currentGeneration: async () => 1 })
      const createdTask = await tasks.createTask(
        ctxA,
        { name: '晨间提醒', payload: '检查昨日进度', cron: '0 9 * * *', channels: 'app', executionMode: 'reminder' },
        { operationId: '66666666-6666-4666-8666-666666666604' },
      )
      expect(createdTask.ok && createdTask.replayed).toBe(false)
      const taskReplay = await tasks.createTask(
        ctxA,
        { name: '晨间提醒', payload: '检查昨日进度', cron: '0 9 * * *', channels: 'app', executionMode: 'reminder' },
        { operationId: '66666666-6666-4666-8666-666666666604' },
      )
      expect(taskReplay.ok && taskReplay.replayed).toBe(true)
      const listTasksA = await tasks.listTasks(ctxA, { enabledOnly: true })
      const listTasksB = await tasks.listTasks(ctxB, { enabledOnly: false })
      expect(listTasksA.ok && listTasksA.value.tasks.map(t => t.name)).toEqual(['晨间提醒'])
      expect(listTasksB.ok && listTasksB.value.tasks.length).toBe(0)
    } finally {
      await h.dispose()
    }
  })
})
