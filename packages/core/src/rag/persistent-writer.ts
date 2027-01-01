import { sessionIndexTarget } from '@gugu/agent/rag/session-index-target'
import { createHash } from 'node:crypto'
import { sql, type Kysely, type Transaction } from 'kysely'
import { dataContext } from '../contracts/index.js'
import { utc } from '../shared/timestamps.js'
import type { RagDocument } from '@gugu/agent/rag/contracts'

type Projection = {
 scope_type: string; scope_id: string; platform: string; bot_id: string; group_id: string
 document_id: string; parent_document_id: string; chunk_count: number; title: string; summary: string
 content: string; content_hash: string; metadata_json: string; source_updated_at: string | null
}
type NewEntry = Projection & {
 owner_user_id:string; source_type:string; source_id:string; document_version:string; chunk_index:number
 indexed_at:string; deleted_at:null
}
type Existing = Projection & { id:number; source_id:string; document_version:string; chunk_index:number; deleted_at:unknown }

function sameProjection(row: Existing, projection: Projection, backend: 'postgres' | 'sqlite'): boolean {
 if (row.deleted_at !== null) return false
 for (const field of Object.keys(projection) as (keyof Projection)[]) {
  if (field === 'source_updated_at' && backend === 'postgres' && projection.source_updated_at !== null) {
   try {
    if (row.source_updated_at !== utc(projection.source_updated_at)) return false
   } catch {
    // 交给数据库处理其接受的其他日期格式。
    return false
   }
  } else if (row[field] !== projection[field]) return false
 }
 return true
}
export type RagIndexWriteFence = { before(tx:Transaction<any>):Promise<void>; after(tx:Transaction<any>):Promise<void> }
const key = (source:string, version:string, chunk:number) => JSON.stringify([source,version,chunk])

/** 索引是可重建投影；来源及其授权必须由可信调用方提供。 */
export function createSqlRagPersistentIndexWriter(db:Kysely<any>,backend:'postgres'|'sqlite') {
 async function write(rawOwner:string,sourceType:string,sourceId:string|null,documents:readonly RagDocument[],signal?:AbortSignal,fence?:RagIndexWriteFence, batch?:Transaction<any>) {
  signal?.throwIfAborted()
  const normalized=dataContext(rawOwner).ownerId,owner=backend==='sqlite'?normalized.replaceAll('-',''):normalized
  if(!sourceType || sourceType==='file')throw new Error('RAG 索引来源无效')
  const sessionTarget = sourceType === 'conversation' && fence
   ? sessionIndexTarget(sourceId) : undefined
  const unique=new Set<string>()
  for(const doc of documents){
   const outsideTarget = sessionTarget
    ? doc.metadata?.session_id !== sessionTarget.sessionId
    : sourceId !== null && doc.source_id !== sourceId
   if(doc.source_type!==sourceType || !doc.source_id || outsideTarget || !doc.parent_id || !doc.document_version || !doc.scope_type || !Number.isSafeInteger(doc.chunk_index) || doc.chunk_index!<0 || !Number.isSafeInteger(doc.chunk_count) || doc.chunk_count!<1 || doc.chunk_index!>=doc.chunk_count!)throw new Error('RAG 索引文档无效')
   const item=key(doc.source_id,doc.document_version,doc.chunk_index!)
   if(unique.has(item))throw new Error('RAG 索引文档重复')
   unique.add(item)
  }
  const apply = async (trx:Transaction<any>) => {
   signal?.throwIfAborted()
   if(fence && !batch)await fence.before(trx)
   // 同一 owner 的来源共用游标；提交必须串行并保证时间水位单调推进。
   if(backend==='postgres')await sql`SELECT pg_advisory_xact_lock(hashtextextended(${owner},0))`.execute(trx)
   const stampResult=backend==='postgres'
    ? await sql<{stamp:string}>`SELECT to_char(GREATEST(clock_timestamp(),COALESCE(MAX(indexed_at)+interval '1 microsecond','epoch'::timestamptz)) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') || '+00:00' AS stamp FROM knowledge_index_entries WHERE owner_user_id=${owner}`.execute(trx)
    // SQLite 联合索引的中间列是来源类型。逐类跳到下一种类型，再取每类最后的时间，
    // 包含墓碑和未知来源，避免每次增量更新都遍历账号下所有索引项。
    : await sql<{stamp:string | null}>`WITH RECURSIVE sources(kind) AS (
      SELECT MIN(source_type) FROM knowledge_index_entries WHERE owner_user_id=${owner}
      UNION ALL
      SELECT (SELECT MIN(source_type) FROM knowledge_index_entries
        WHERE owner_user_id=${owner} AND source_type>sources.kind)
      FROM sources WHERE kind IS NOT NULL
    )
    SELECT MAX((SELECT MAX(indexed_at) FROM knowledge_index_entries
      WHERE owner_user_id=${owner} AND source_type=sources.kind)) AS stamp FROM sources`.execute(trx)
   let stamp=stampResult.rows[0]?.stamp
   if(backend==='sqlite'){
    const previous=stamp?Date.parse(`${String(stamp).replace(' ','T').replace(/Z$/,'')}Z`):0
    if(stamp&&!Number.isFinite(previous))throw new Error('RAG 索引时间无效')
    stamp=new Date(Math.max(Date.now(),previous+1)).toISOString().replace('T',' ').replace('Z','000')
   }
   if(!stamp)throw new Error('RAG 索引时间无效')
   // 消息 ID 全局唯一。按所属会话查出旧版本，包含压缩水位以前需要撤回的消息。
   let whereSource = sourceId===null ? sql`` : sql`AND source_id=${sourceId}`
   if (sessionTarget) {
    const summary = sessionTarget.sessionId + ':summary'
    const messages = sql`SELECT CAST(m.id AS TEXT) FROM agent_messages m JOIN agent_sessions s ON s.id=m.session_id
      WHERE s.id=${Number(sessionTarget.sessionId)} AND s.user_id=${owner}
        AND m.message_seq>${sessionTarget.baseline}`
    // SQLite 用单个 IN 命中 owner、类型、来源三列索引，避免 OR 扫描整个账号。
    // PostgreSQL 保留独立摘要条件，避免对每条旧投影重复执行联合子查询。
    whereSource = backend === 'sqlite'
      ? sql`AND source_id IN (SELECT ${summary} UNION ALL ${messages})`
      : sql`AND (source_id=${summary} OR source_id IN (${messages}))`
   }
   const sourceUpdatedAt=backend==='postgres'
    ? sql`replace(to_char(source_updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US'),'.000000','') || '+00:00'`
    : sql`source_updated_at`
   const result=await sql<Existing>`SELECT id,source_id,document_version,chunk_index,deleted_at,
    scope_type,scope_id,platform,bot_id,group_id,document_id,parent_document_id,chunk_count,title,summary,
    CASE WHEN deleted_at IS NULL THEN content ELSE '' END AS content,content_hash,
    CASE WHEN deleted_at IS NULL THEN CAST(metadata_json AS TEXT) ELSE '' END AS metadata_json,
    ${sourceUpdatedAt} AS source_updated_at
    FROM knowledge_index_entries WHERE owner_user_id=${owner} AND source_type=${sourceType} ${whereSource}`.execute(trx)
   const existing=new Map(result.rows.map(row=>[key(row.source_id,row.document_version,Number(row.chunk_index)),row]))
   let inserted=0,updated=0,deleted=0
   // 每行 22 个参数，32 行仍低于 SQLite 旧版的 999 参数限制。批次共用事务和水位。
   const additions: NewEntry[] = []
   async function flushAdditions() {
    if (!additions.length) return
    signal?.throwIfAborted()
    await trx.insertInto('knowledge_index_entries').values(additions).execute()
    inserted += additions.length
    additions.length = 0
   }
   for(const doc of documents){
    signal?.throwIfAborted()
    const row=existing.get(key(doc.source_id!,doc.document_version!,doc.chunk_index!)),content=doc.content??''
    const projection: Projection = {
     scope_type:doc.scope_type,scope_id:doc.scope_id||'',platform:doc.platform||'',bot_id:doc.bot_id||'',group_id:doc.group_id||'',
     document_id:doc.parent_id!,parent_document_id:doc.parent_id!,chunk_count:doc.chunk_count!,title:doc.title||'',summary:doc.summary||'',
     content,content_hash:createHash('sha256').update(content.trim(),'utf8').digest('hex'),metadata_json:JSON.stringify(doc.metadata??{}),
     source_updated_at:doc.updated_at&&Number.isFinite(Date.parse(doc.updated_at))?doc.updated_at:null,
    }
    if(row){
     // 相同投影不推进索引水位，也不触发快照失效。
     if(sameProjection(row,projection,backend))continue
     // 会话追加消息不应重写全历史。这里保留消息投影生成时的会话时间，
     // 列表和搜索的当前时间由 agent_sessions 提供。仍逐字段校验正文、上下文与授权。
     if(sourceType==='conversation' && doc.metadata?.kind==='message'
       && row.deleted_at===null && row.metadata_json!==projection.metadata_json){
      let prior: { session_updated_at?: unknown } | null = null
      try { prior=JSON.parse(row.metadata_json) }
      catch { /* 无法核对旧元数据时，按下方正常写入完整投影。 */ }
      if(typeof prior?.session_updated_at==='string' && sameProjection(row,{
       ...projection,metadata_json:JSON.stringify({...doc.metadata,session_updated_at:prior.session_updated_at}),
      },backend))continue
     }
     await trx.updateTable('knowledge_index_entries').set({...projection,deleted_at:null,indexed_at:stamp})
      .where('id','=',row.id).where('owner_user_id','=',owner).execute()
     updated++
    }else{
     additions.push({...projection,owner_user_id:owner,source_type:sourceType,
      source_id:doc.source_id!,document_version:doc.document_version!,chunk_index:doc.chunk_index!,indexed_at:stamp,deleted_at:null})
     if (additions.length === 32) await flushAdditions()
    }
   }
   await flushAdditions()
   const removed = []
   for(const [item,row] of existing){
    if(!unique.has(item) && row.deleted_at===null) removed.push(row.id)
   }
   for(let i=0;i<removed.length;i+=256){
    signal?.throwIfAborted()
    const ids = removed.slice(i,i+256)
    await sql`UPDATE knowledge_index_entries SET deleted_at=${stamp},indexed_at=${stamp}
      WHERE owner_user_id=${owner} AND id IN (${sql.join(ids)})`.execute(trx)
    deleted += ids.length
   }
   signal?.throwIfAborted()
   if(fence && !batch)await fence.after(trx)
   return {inserted,updated,deleted}
  }
  return batch ? apply(batch) : db.transaction().execute(apply)
 }
 return {
  async replaceSessionBatch(owner:string, targets:readonly { id:string; documents:readonly RagDocument[] }[], fence:RagIndexWriteFence, signal?:AbortSignal) {
   return db.transaction().execute(async tx => {
    await fence.before(tx)
    for (const target of targets) {
     if (!sessionIndexTarget(target.id)) throw new Error('会话索引范围无效')
     await write(owner,'conversation',target.id,target.documents,signal,fence,tx)
    }
    await fence.after(tx)
   })
  },
  replaceSource:(owner:string,sourceType:string,documents:readonly RagDocument[],signal?:AbortSignal)=>write(owner,sourceType,null,documents,signal),
  replaceDocument:(owner:string,sourceType:string,sourceId:string,documents:readonly RagDocument[],signal?:AbortSignal)=>{
   if(!sourceId)throw new Error('RAG 索引来源 ID 无效')
   return write(owner,sourceType,sourceId,documents,signal)
  },
  replaceFenced:(owner:string,sourceType:string,sourceId:string|null,documents:readonly RagDocument[],fence:RagIndexWriteFence,signal?:AbortSignal)=>write(owner,sourceType,sourceId,documents,signal,fence),
 }
}
