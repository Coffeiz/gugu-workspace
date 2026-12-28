import { parentPort, workerData } from 'node:worker_threads'
import { automaticRagSources } from '@gugu/agent/rag/automatic-corpus'
import type { RagDocument } from '@gugu/agent/rag/contracts'
import { createRagLexicalIndex } from '@gugu/agent/rag/lexical-index'
import { getAgentRagJieba } from '@gugu/agent/rag/node-jieba'
import { configureRagJieba } from '@gugu/agent/rag/tokenizer'
import { retrieveScopedLexical, type ScopedSearchOptions } from '@gugu/agent/rag/scoped-search'
import { projectRagDocument, ragRevision, type IndexRow } from './persistent-index.js'

export type OwnerWork =
  | { kind: 'reset' | 'warm' }
  | { kind: 'page'; ids: number[]; rows: IndexRow[] }
  | { kind: 'search'; query: string; options: ScopedSearchOptions }

const owner: string = workerData.owner
const rows = new Map<number, { source: string; stamp: string; document?: RagDocument }>()
const lexical = createRagLexicalIndex(owner)
let snapshot: { revision: string | null; documents: RagDocument[] } | undefined

function current() {
  if (snapshot) return snapshot
  const revisions = new Map<string, string>()
  const documents: RagDocument[] = []
  // 保留持久索引按行号的顺序，包括多版本同键时最后一项覆盖的语义。
  for (const id of [...rows.keys()].sort((a, b) => a - b)) {
    const { source, stamp, document } = rows.get(id)!
    if (stamp > (revisions.get(source) ?? '')) revisions.set(source, stamp)
    if (document) documents.push(document)
  }
  return snapshot = { revision: ragRevision(revisions), documents }
}

async function execute(job: OwnerWork) {
  switch (job.kind) {
    case 'reset':
      rows.clear()
      snapshot = undefined
      return
    case 'page':
      for (const id of job.ids) rows.delete(id)
      for (const row of job.rows) {
        const visible = row.deleted_at === null && (row.scope_type === '' || row.scope_type === 'owner')
        rows.set(Number(row.id), { source: row.source_type, stamp: row.indexed_stamp,
          document: visible ? projectRagDocument(row) : undefined })
      }
      snapshot = undefined
      return
    case 'warm': {
      configureRagJieba(getAgentRagJieba())
      const { revision, documents } = current()
      const sources = new Set<string>(automaticRagSources)
      const unique = new Map(documents.filter(doc => sources.has(doc.source_type)).map(doc => [doc.id, doc]))
      lexical.replace(owner, revision ?? 'empty', [...unique.values()])
      return
    }
    case 'search':
      return retrieveScopedLexical({
        authorize: async (candidate, scope) => candidate === owner && scope.scope_type === 'owner' && !scope.scope_id,
        index: { snapshotForScope: async () => current() },
        lexicalCorpus(candidate, revision, documents) {
          lexical.synchronize(candidate, revision, documents)
          return lexical
        },
      }, owner, [{ scope_type: 'owner', scope_id: '' }], job.query, job.options)
  }
}

parentPort!.on('message', async (job: OwnerWork) => {
  try { parentPort!.postMessage({ result: await execute(job) }) }
  catch { parentPort!.postMessage({ failed: true }) }
})
