import { readTraceMetadata } from '@gugu/core/host/worker-sessions'
import type { Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
import { createLoopScopeWorker } from '../observation/loopscope.js'

export function createDesktopLoopScope(env: Readonly<NodeJS.ProcessEnv>, db: Kysely<Database>, ownerId: string) {
  const worker = createLoopScopeWorker({
    enabled: env.LOOPSCOPE_ENABLED,
    endpoint: env.LOOPSCOPE_ENDPOINT,
    readMetadata: sessionId => readTraceMetadata(db, ownerId, sessionId),
  })
  if (worker) return { observation: worker.forSource('desktop'), close: worker.close }
}
