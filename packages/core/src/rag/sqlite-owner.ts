import { Worker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { setImmediate as yieldThread } from 'node:timers/promises'
import { sql } from 'kysely'
import { configureRagJieba } from '@gugu/agent/rag/tokenizer'
import { getAgentRagJieba } from '@gugu/agent/rag/node-jieba'
import type { OwnerLexicalSearch } from '@gugu/agent/rag/scoped-search'
import type { SqlDataRuntime } from '../data/runtime.js'
import { dataContext } from '../contracts/index.js'
import type { IndexRow } from './persistent-index.js'
import type { OwnerWork } from './owner-worker.js'

type Database = SqlDataRuntime['db']
type Result = Awaited<ReturnType<OwnerLexicalSearch>>
const active = new WeakMap<Database, ReturnType<typeof createCorpus>>()

/** 每个桌面工作区持有一个只服务本账号的索引。其他宿主及显式工具仍使用各自的实时授权读取。 */
export function startSqliteOwnerCorpus(db: Database, ownerId: string) {
  if (active.has(db)) throw new Error('工作区索引已启动')
  const corpus = createCorpus(db, ownerId)
  active.set(db, corpus)
  return corpus
}

export function sqliteOwnerCorpus(db: Database, ownerId: string) {
  const corpus = active.get(db)
  if (corpus && corpus.ownerId !== ownerId) throw new Error('索引账号不匹配')
  return corpus
}

function createCorpus(db: Database, ownerId: string) {
  const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
  const stop = new AbortController()
  const { signal } = stop
  const worker = new Worker(join(dirname(createRequire(import.meta.url).resolve('@gugu/core/agent/rag')), 'owner-worker.js'),
    { workerData: { owner: ownerId }, execArgv: [] })
  let rejectCurrent: ((error: Error) => void) | undefined
  let failed = false
  const failure = () => new Error('工作区检索线程已中断')
  function fail() {
    failed = true
    rejectCurrent?.(failure())
  }
  worker.on('error', fail).on('exit', fail)
  worker.unref()
  async function send(job: OwnerWork) {
    signal.throwIfAborted()
    if (failed) throw failure()
    try {
      worker.ref()
      return await new Promise<Result | undefined>((resolve, reject) => {
        rejectCurrent = reject
        worker.once('message', data => data.failed ? reject(failure()) : resolve(data.result))
        worker.postMessage(job)
      })
    } finally {
      rejectCurrent = undefined
      worker.unref()
    }
  }

  // 独占连接不允许另一线程重新打开数据库。临时触发器与业务写入同事务，只保留变动行号。
  const events = [['INSERT', 'NEW'], ['DELETE', 'OLD'], ['UPDATE', 'OLD'], ['UPDATE', 'NEW']] as const
  async function install() {
    await sql`CREATE TEMP TABLE IF NOT EXISTS rag_dirty(id INTEGER PRIMARY KEY)`.execute(db)
    for (const [event, row] of events) {
      await sql.raw(`CREATE TEMP TRIGGER IF NOT EXISTS rag_dirty_${event}_${row}
        AFTER ${event} ON main.knowledge_index_entries BEGIN
        INSERT INTO rag_dirty(id) VALUES (${row}.id) ON CONFLICT(id) DO NOTHING; END`).execute(db)
    }
  }
  // 非本人范围及已删除行只参与版本计算，不将其正文或元数据送进线程。
  const fields = ['source_id', 'scope_id', 'platform', 'bot_id', 'group_id', 'document_id',
    'parent_document_id', 'document_version', 'chunk_index', 'chunk_count', 'title', 'summary',
    'content', 'metadata_json', 'source_updated_at']
  const columns = sql`id,indexed_at AS indexed_stamp,deleted_at,source_type,scope_type,
    ${sql.join(fields.map(name => sql`CASE WHEN deleted_at IS NULL AND scope_type IN ('owner','')
      THEN ${sql.ref(name)} END AS ${sql.ref(name)}`))}`
  const filter = sql`owner_user_id=${owner} AND source_type<>'file'`
  const pageSize = 128
  let version = -1
  async function dataVersion() {
    return (await sql<{data_version:number}>`PRAGMA data_version`.execute(db)).rows[0]!.data_version
  }
  async function load() {
    await send({ kind: 'reset' })
    version = await dataVersion()
    await sql`DELETE FROM temp.rag_dirty`.execute(db)
    let last = 0
    while (true) {
      await yieldThread(undefined, { signal })
      const { rows } = await sql<IndexRow>`SELECT ${columns} FROM knowledge_index_entries
        WHERE ${filter} AND id>${last} ORDER BY id LIMIT ${pageSize}`.execute(db)
      if (rows.length) await send({ kind: 'page', rows, ids: [] })
      if (rows.length < pageSize) break
      last = Number(rows.at(-1)!.id)
    }
    await send({ kind: 'warm' })
  }

  async function sync() {
    // 其他连接提交不会触发本连接的临时触发器。检测到外部写入时重建，绝不借用旧权限范围。
    if (version !== await dataVersion()) await load()

    while (true) {
      signal.throwIfAborted()
      const { rows: dirty } = await sql<{id:number}>`DELETE FROM temp.rag_dirty
        WHERE id IN (SELECT id FROM temp.rag_dirty LIMIT ${pageSize}) RETURNING id`.execute(db)
      if (!dirty.length) break
      const ids = dirty.map(row => row.id)
      const { rows } = await sql<IndexRow>`SELECT ${columns} FROM knowledge_index_entries
        WHERE id IN (${sql.join(ids)}) AND ${filter}`.execute(db)
      await send({ kind: 'page', ids, rows })
      if (ids.length < pageSize) continue
      await yieldThread(undefined, { signal })
    }
    if (version !== await dataVersion()) throw new Error('检索期间数据库已变更')
  }

  async function refresh() {
    try { return await sync() }
    catch (reason) {
      // 任务中断时变动行可能已经出队，下一次必须重新读取，不能返回旧快照。
      version = -1
      throw reason
    }
  }

  let ready = false
  let error: unknown
  let queue = (async () => {
    await install()
    await load()
    configureRagJieba(getAgentRagJieba())
    ready = true
  })().catch(reason => { error = reason })
  const search: OwnerLexicalSearch = async (candidate, query, options, abort) => {
    if (candidate !== ownerId) throw new Error('索引账号不匹配')
    const started = performance.now()
    const task = queue.then(async () => {
      abort?.throwIfAborted()
      if (error) throw error
      const acquired = performance.now()
      await refresh()
      abort?.throwIfAborted()
      const synced = performance.now()
      const result = await send({ kind: 'search', query, options })
      if (!result) throw failure()
      abort?.throwIfAborted()
      result.stageMs.owner_queue_ms = Math.round(acquired - started)
      result.stageMs.owner_refresh_ms = Math.round(synced - acquired)
      result.stageMs.owner_sync_ms = Math.round(synced - started)
      result.stageMs.owner_worker_ms = Math.round(performance.now() - synced)
      return result
    })
    queue = task.then(() => {}, () => {})
    return task
  }
  return {
    ownerId, search,
    // 索引写事务提交后提前消化增量。查询仍在同一队列中重新校验版本和后续变更。
    refreshAfterWrite() {
      const task = queue.then(async () => {
        if (!signal.aborted && ready && !failed) await refresh()
      })
      queue = task.catch(() => {})
      return task
    },
    releaseSnapshot() {
      const task = queue.then(async () => {
        if (!signal.aborted && ready && !failed) await send({ kind: 'release' })
      })
      queue = task.catch(() => {})
      return task
    },
    get ready() {
      if (error) throw error
      if (failed) throw failure()
      return ready
    },
    async close() {
      if (signal.aborted) return
      stop.abort()
      await worker.terminate()
      await queue
      try {
        for (const [event, row] of events)
          await sql.raw(`DROP TRIGGER IF EXISTS temp.rag_dirty_${event}_${row}`).execute(db)
        await sql`DROP TABLE IF EXISTS temp.rag_dirty`.execute(db)
      } finally {
        active.delete(db)
      }
    },
  }
}
