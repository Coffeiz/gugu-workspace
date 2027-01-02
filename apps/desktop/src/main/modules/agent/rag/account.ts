import { stableJson } from '@gugu/agent/context/history/canonical-history'
import type { DesktopMemoryFiles } from '@gugu/core/memory/desktop-files'
import type { RagQueryEmbeddingSettings } from '@gugu/core/rag'
import {
  startSqliteOwnerCorpus, createHostRagSources, createKnowledgeRagSource, createMemoryRagSource, createSqlMemoryScopeStateReader,
} from '@gugu/core/rag'
import type { SqlDataRuntime } from '@gugu/core/data'
import { createLocalAgentKnowledgeReadStore } from '@gugu/agent/knowledge/local-store'
import { createSqliteAgentMemoryRagStorage, createSqliteAgentMemoryRagVectors } from '@gugu/core/host/memory'
import { type NodeProviderTransportOptions } from '@gugu/model-gateway/providers/transport/node'
import { startDesktopRagWorker } from './rag-worker.js'

export function startAccountRag(core: SqlDataRuntime, ownerId: string, memoryFiles: DesktopMemoryFiles | undefined,
  knowledgeStore: ReturnType<typeof createLocalAgentKnowledgeReadStore>) {
  const { db } = core
  const corpus = startSqliteOwnerCorpus(db, ownerId)
  let embeddingGeneration = 0
  let memoryEmbedding: {
    settings: RagQueryEmbeddingSettings
    resolveProxy: NodeProviderTransportOptions['resolveProxy']
    controller: AbortController
  } | undefined
  let memoryWarmup: Promise<void> | undefined
  const ragSources = {
    ...createHostRagSources(core),
    memory: async (owner: string, source: string | null, signal?: AbortSignal, reportSnapshot?: (revision: string) => void) => {
      const storage = await createSqliteAgentMemoryRagStorage(db, owner, signal, memoryFiles)
      const memorySource = createMemoryRagSource({
        storage, scopeState: { getMemoryScopeState: createSqlMemoryScopeStateReader(db) },
        scopes: async () => [],
      })
      const documents = await memorySource(owner, source, signal)
      reportSnapshot?.(storage.revision)
      const config = memoryEmbedding
      if (config && signal && owner === ownerId && memoryFiles && !signal.aborted) {
        const warmupSignal = AbortSignal.any([signal, config.controller.signal])
        memoryWarmup = (memoryWarmup ?? Promise.resolve()).then(async () => {
          if (warmupSignal.aborted) return
          const vectors = await createSqliteAgentMemoryRagVectors(db, owner, config.settings, memoryFiles, config.resolveProxy)
          try { await vectors.warmDocuments(documents, warmupSignal) }
          finally { await vectors.close() }
        }).catch(() => {})
      }
      return documents
    },
    knowledge: createKnowledgeRagSource(knowledgeStore),
  }
  const ragWorker = startDesktopRagWorker(db, ownerId, ragSources, () => embeddingGeneration, corpus.refreshAfterWrite)

  function invalidateEmbedding() {
    embeddingGeneration++
    memoryEmbedding?.controller.abort()
    memoryEmbedding = undefined
  }
  return {
    get generation() { return embeddingGeneration },
    enqueueMemoryRebuild: ragWorker.enqueueMemoryRebuild,
    invalidateEmbedding,
    updateEmbedding(embedding: RagQueryEmbeddingSettings | undefined, resolveProxy: NodeProviderTransportOptions['resolveProxy']) {
      const embeddingChanged = stableJson(memoryEmbedding?.settings ?? null) !== stableJson(embedding ?? null)
        || Boolean(memoryEmbedding?.resolveProxy) !== Boolean(embedding && resolveProxy)
      if (embeddingChanged) {
        memoryEmbedding?.controller.abort()
        memoryEmbedding = embedding ? { settings: embedding, resolveProxy, controller: new AbortController() } : undefined
      }
      return embeddingChanged
    },
    get lastMemoryRevision() { return ragWorker.lastMemoryRevision },
    async close() {
      invalidateEmbedding()
      try { await Promise.all([ragWorker.close(), corpus.close()]) } finally { await memoryWarmup }
    },
  }
}
