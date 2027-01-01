import type { SqlDataRuntime } from '@gugu/core/data'
import { createSqlRagRebuildWorker, enqueueMissingAgentRagBaselines, reconcileSqliteMemoryIndex } from '@gugu/core/agent/rag'

export type MemoryRebuild = { revision: string | number; generation: number; warmVectors: boolean }

export function startDesktopRagWorker(
  db: SqlDataRuntime['db'], ownerId: string,
  sources: Parameters<typeof createSqlRagRebuildWorker>[2],
  currentEmbeddingGeneration: () => number,
  refreshAfterWrite: () => Promise<void>,
) {
  const rebuildRag = createSqlRagRebuildWorker(db, 'sqlite', sources)
  let ragWorkerStopped = false
  let ragBaselineEnqueued = false
  let lastMemoryRevision: string | number | undefined
  let pendingMemoryRebuild: MemoryRebuild | undefined
  let ragWorkerTimer: ReturnType<typeof setTimeout> | undefined
  let ragWorkerResolveWait: (() => void) | undefined

  async function runRagWorker(signal: AbortSignal): Promise<void> {
    while (!ragWorkerStopped && !signal.aborted) {
      try {
        if (!ragBaselineEnqueued) {
          await enqueueMissingAgentRagBaselines(db, 'sqlite', Object.keys(sources))
          ragBaselineEnqueued = true
        }
        const pending = pendingMemoryRebuild
        if (pending) {
          await db.transaction().execute(async tx => {
            if (pending.generation === currentEmbeddingGeneration())
              await reconcileSqliteMemoryIndex(tx, ownerId, pending.revision, pending.warmVectors)
          })
          if (pending.generation === currentEmbeddingGeneration()) lastMemoryRevision = pending.revision
          if (pendingMemoryRebuild === pending) pendingMemoryRebuild = undefined
        }
        const result = await rebuildRag(signal)
        if (result === 'ready') {
          await refreshAfterWrite()
          continue
        }
        if (result === 'superseded') continue
      } catch {
        if (signal.aborted) break
      }
      if (ragWorkerStopped || signal.aborted) break
      await new Promise<void>(resolve => {
        const finishWait = () => {
          ragWorkerResolveWait = undefined
          resolve()
        }
        ragWorkerResolveWait = finishWait
        ragWorkerTimer = setTimeout(finishWait, 1_000)
        ragWorkerTimer.unref?.()
      })
      ragWorkerTimer = undefined
    }
  }

  const ragWorkerAbort = new AbortController()
  const ragWorkerTask = runRagWorker(ragWorkerAbort.signal)

  return {
    get lastMemoryRevision() { return lastMemoryRevision },
    enqueueMemoryRebuild(rebuild: MemoryRebuild) {
      const warmVectors = rebuild.warmVectors || (pendingMemoryRebuild?.generation === rebuild.generation && pendingMemoryRebuild.warmVectors)
      pendingMemoryRebuild = { ...rebuild, warmVectors }
    },
    async close() {
      ragWorkerStopped = true
      ragWorkerAbort.abort(new Error('桌面 RAG Worker 已停止'))
      if (ragWorkerTimer) clearTimeout(ragWorkerTimer)
      ragWorkerResolveWait?.()
      await ragWorkerTask
    },
  }
}
