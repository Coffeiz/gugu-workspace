import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import SQLite from 'better-sqlite3'
import { Kysely, SqliteDialect } from 'kysely'
import { expect, it } from 'vitest'
import { initializeSqlite } from '../../../src/data/sqlite.js'
import { createSqlRagPersistentIndexWriter } from '../../../src/rag/persistent-writer.js'

it('单会话刷新用来源键查旧索引，只撤回该账号的摘要和水位之后的消息', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gugu-index-'))
  const owner = randomUUID(), key = owner.replaceAll('-', '')
  try {
    const path = join(dir, 'core.db')
    await initializeSqlite(path, owner)
    const database = new SQLite(path)
    const plans: string[] = []
    const db = new Kysely({
      dialect: new SqliteDialect({ database }),
      log(event) {
        const { sql, parameters } = event.query
        if (event.level !== 'query' || !/^SELECT/i.test(sql.trim())) return
        const rows = database.prepare('EXPLAIN QUERY PLAN ' + sql).all(...parameters) as { detail: string }[]
        plans.push(...rows.map(row => row.detail))
      },
    })
    try {
      const session = database.prepare("INSERT INTO agent_sessions(id,user_id,title,title_locked,summary,context_epoch,created_at,updated_at) VALUES (?,?,'',0,'',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)")
      session.run(1, key)
      session.run(2, key)
      database.exec(`INSERT INTO agent_messages(id,session_id,message_seq,role,content,created_at) VALUES
        (11,1,1,'user','',CURRENT_TIMESTAMP),(12,1,2,'assistant','',CURRENT_TIMESTAMP),(13,2,1,'user','',CURRENT_TIMESTAMP)`)
      const add = database.prepare("INSERT INTO knowledge_index_entries(owner_user_id,source_type,source_id,document_id,document_version,content_hash) VALUES (?,'conversation',?,'d','v','h')")
      for (const id of ['11', '12', '13', '1:summary', '2:summary']) add.run(key, id)
      const other = randomUUID().replaceAll('-', '')
      add.run(other, '12')
      // 账号水位包含其他类型的墓碑，但不能被其他账号推进。
      database.prepare("UPDATE knowledge_index_entries SET indexed_at='2099-01-01 00:00:00.000000' WHERE owner_user_id=?").run(other)
      database.prepare(`INSERT INTO knowledge_index_entries(owner_user_id,source_type,source_id,document_id,document_version,content_hash,indexed_at,deleted_at)
        VALUES (?,'other','12','d','v','h','2090-01-01 00:00:00.000000',CURRENT_TIMESTAMP)`).run(key)
      const writer = createSqlRagPersistentIndexWriter(db, 'sqlite')
      const fence = { async before() {}, async after() {} }
      const result = await writer.replaceFenced(owner, 'conversation', '1:session:1', [], fence)
      expect(result.deleted).toBe(2)
      expect(database.prepare('SELECT owner_user_id,source_id FROM knowledge_index_entries WHERE source_type=\'conversation\' AND deleted_at IS NOT NULL ORDER BY id').all())
        .toEqual(['12', '1:summary'].map(source_id => ({ owner_user_id: key, source_id })))
      expect(database.prepare("SELECT DISTINCT indexed_at FROM knowledge_index_entries WHERE source_type='conversation' AND deleted_at IS NOT NULL").pluck().all())
        .toEqual(['2090-01-01 00:00:00.001000'])
      expect(plans.some(plan => /SEARCH knowledge_index_entries .*\bsource_id=\?/.test(plan))).toBe(true)
      expect((await writer.replaceFenced(owner, 'conversation', '1:session:1', [], fence)).deleted).toBe(0)
    } finally { await db.destroy() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

it('跨批次写入和撤回共用事务，租约失效时整批回滚', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gugu-index-batch-'))
  try {
    const path = join(dir, 'core.db')
    const owner = randomUUID()
    await initializeSqlite(path, owner)
    const database = new SQLite(path)
    const db = new Kysely({ dialect: new SqliteDialect({ database }) })
    try {
      const writer = createSqlRagPersistentIndexWriter(db, 'sqlite')
      const documents = Array.from({ length: 273 }, (_, index) => ({
        id: String(index), parent_id: 'doc', source_type: 'project' as const, source_id: '1',
        document_version: 'v', chunk_index: index, chunk_count: 273, text: '样例', content: '样例',
        title: '项目', summary: '', scope_type: 'owner' as const, scope_id: '',
      }))
      const count = () => database.prepare('SELECT COUNT(*) FROM knowledge_index_entries WHERE deleted_at IS NULL').pluck().get()
      const expired = { async before() {}, async after() { throw new Error('租约已失效') } }
      await expect(writer.replaceFenced(owner, 'project', '1', documents, expired)).rejects.toThrow('租约已失效')
      expect(count()).toBe(0)
      expect((await writer.replaceDocument(owner, 'project', '1', documents)).inserted).toBe(273)
      await expect(writer.replaceFenced(owner, 'project', '1', [], expired)).rejects.toThrow('租约已失效')
      expect(count()).toBe(273)
      expect((await writer.replaceDocument(owner, 'project', '1', [])).deleted).toBe(273)
      expect(count()).toBe(0)
    } finally { await db.destroy() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})
