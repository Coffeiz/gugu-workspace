import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'

const hash = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex')
if (isMainThread) {
  const roots = process.argv.slice(2)
  if (roots.length !== 2) throw Error('请传入基线和候选仓库路径')
  const corpus = JSON.parse(readFileSync(new URL('../../../docs/testing/fixtures/rag-relevance-corpus.json', import.meta.url), 'utf8'))
  for (let round = 1; round <= 3; round++) {
    for (const [i, root] of roots.entries()) {
      const worker = new Worker(new URL(import.meta.url), { workerData: {
        round, corpus, candidate: !!i, base: pathToFileURL(resolve(root, 'packages/agent/dist/rag')).href,
      } })
      worker.on('message', result => console.log(JSON.stringify(result)))
      await new Promise<void>((done, reject) => {
        worker.once('error', reject)
        worker.once('exit', code => code ? reject(Error('检索对照中止')) : done())
      })
    }
  }
} else {
  const { round, corpus, candidate, base } = workerData
  const { createRagLexicalIndex } = await import(base + '/lexical-index.js')
  const { getAgentRagJieba } = await import(base + '/node-jieba.js')
  const { configureRagJieba, tokenizeRaw } = await import(base + '/tokenizer.js')
  const heap = () => { global.gc?.(); return process.memoryUsage().heapUsed }
  const before = heap()
  const started = performance.now()
  configureRagJieba(getAgentRagJieba())
  const init = performance.now() - started
  const owner = corpus.owner_id
  const docs = Array.from({ length: 200 }, (_, i) => corpus.documents.map(doc => ({
    ...doc, id: doc.id + '-' + i, parent_id: doc.id, document_version: 'v1', text: doc.text.repeat(8),
  }))).flat()
  const corpusHeap = heap()
  const index = createRagLexicalIndex(owner, candidate ? { immutableWorkerInput: true } : undefined)
  const startIndex = performance.now()
  index.replace(owner, 'v1', docs)
  const build = performance.now() - startIndex
  const indexHeap = heap()
  const queries = corpus.queries.map(item => item.query)
  const lookup = (query: string) => index.search(owner, query, corpus.top_k, [], { scope_type: 'owner', scope_id: owner }).results
  const digest = hash(queries.map(query => [tokenizeRaw(query), lookup(query).map(item => [item.id, item.score])]))
  const times: number[] = []
  for (let n = 0; n < 120; n++) {
    const start = performance.now()
    lookup(queries[n % queries.length])
    times.push(performance.now() - start)
  }
  parentPort!.postMessage({ round, candidate, seed: hash(docs), size: docs.length, digest,
    before, corpusHeap, indexHeap, init, build, p95: times.sort((a,b) => a - b)[113] })
}
