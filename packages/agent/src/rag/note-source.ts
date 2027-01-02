import { dataContext } from '@gugu/agent/shared/core-contracts'
import { utc } from '@gugu/agent/shared/timestamps'
type NoteRagRow = { id: number | string; kind: string; title?: string | null; content_plain?: string | null; content_md?: string | null; version?: number | string | null; indexed_hash?: string | null; updated_at: string }
type MindNoteReader = { listForRag(owner: string, id: number | null, signal?: AbortSignal): Promise<readonly NoteRagRow[]> }
import { buildSourceDocuments } from './index-builder.js'
type RagRebuildSource = (ownerId: string, sourceId: string | null, signal?: AbortSignal) => Promise<readonly import('./contracts.js').RagDocument[]>

/** 使用共享 Mind 查询，只重建已授权 owner 的时间流记录。 */
export function createNoteRagSource(reader:MindNoteReader):RagRebuildSource {
 return async (rawOwner,sourceId,signal)=>{
  signal?.throwIfAborted()
  const owner=dataContext(rawOwner).ownerId
  if(sourceId!==null&&!/^[1-9]\d*$/u.test(sourceId))throw new Error('RAG 便签标识无效')
  const id=sourceId===null?null:Number(sourceId)
  if(id!==null&&!Number.isSafeInteger(id))throw new Error('RAG 便签标识无效')
  const notes=await reader.listForRag(owner,id,signal)
  signal?.throwIfAborted()
  return buildSourceDocuments({note:notes.map(note=>({id:String(note.id),kind:note.kind,title:note.title||'',content_plain:note.content_plain||'',content_md:note.content_md||'',version_parts:[String(note.id),String(note.version||''),note.indexed_hash||''],updated_at:utc(note.updated_at).replace(' ','T'),scope:{scope_type:'owner',scope_id:''}}))})
 }
}
