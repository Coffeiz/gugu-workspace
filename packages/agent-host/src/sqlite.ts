import type { Kysely, Transaction } from 'kysely'
import type { Database } from '@gugu/database/schema'
import { formatAgentHistoryMessageTime } from '@gugu/agent/context/history/time'
import type { SqliteSessionEffects } from '@gugu/agent-store/run/sqlite/store'
import { createAgentChatService } from '@gugu/agent/chat-service'
import type { AgentRunner, CanonicalRunContext, RunIdentity } from '@gugu/agent/models'
import { createAgentRuntime, type AgentRuntimeOptions } from '@gugu/agent/runtime'
import { projectAgentRunEvent, type AgentRunEventProjection } from '@gugu/agent/harness/events/event-projection'
import { createSqliteAgentAdmission, type AdmissionEffects } from '@gugu/agent-store/run/sqlite/admission'
import { hasDurableHistoryCompaction } from '@gugu/agent/harness/persistence/history-compaction'
import { projectCanonicalRunHistory } from '@gugu/agent/harness/persistence/history-projection'
import type { writeSqliteAgentHistory } from './sqlite/history.js'
import { stageDesktopFinal } from './sqlite/effects.js'
import { createSqliteAgentRunCoordination } from '@gugu/agent-store/run/sqlite/coordination'
import { createSqliteAgentRunLeasePort, createSqliteAgentRunStore } from '@gugu/agent-store/run/sqlite/store'

interface SqliteAgentPersistenceOptions<C> {
  bindings: {
    sessionEffects(db: Kysely<Database>): SqliteSessionEffects
    admissionEffects: AdmissionEffects
    writeSqliteAgentHistory: typeof writeSqliteAgentHistory
    applySqliteAgentSnapshot(tx: Transaction<Database>, identity: RunIdentity, context: CanonicalRunContext): Promise<void>
  }
  db: Kysely<Database>
  secret: string
  admission: NonNullable<Parameters<typeof createSqliteAgentAdmission>[2]>
  history: Parameters<typeof createSqliteAgentRunStore<C>>[3]
  projection: AgentRunEventProjection
  settleStoppedRun?: (identity: RunIdentity, cause?: unknown) => Promise<void>
  diagnose?: (code: 'finalization_hook_failed', failure: { identity: RunIdentity; phase: 'idle'; error: unknown }) => void
}

/** 所有本机运行端口借用同一个 SQLite 连接，只在事务提交后唤醒订阅。 */
export function createSqliteAgentPersistence<C>(options: SqliteAgentPersistenceOptions<C>) {
  const store = createSqliteAgentRunStore<C>(options.bindings.sessionEffects(options.db), options.db, options.secret, options.history)
  const leases = createSqliteAgentRunLeasePort(options.db)
  const coordination = createSqliteAgentRunCoordination(options.db, store)
  const admission = createSqliteAgentAdmission(options.bindings.admissionEffects, options.db, options.admission)
  return {
    store,
    leases,
    cancellation: coordination.cancellation,
    events: coordination.events,
    createChat(harness: Pick<AgentRunner<C>, 'start' | 'cancel'>) {
      return createAgentChatService({
        ...admission,
        ...coordination,
        async failStart(identity, cause) {
          try { await coordination.failStart(identity) }
          catch (error) {
            try { options.diagnose?.('finalization_hook_failed', { identity, phase: 'idle', error }) }
            catch { /* 诊断失败不得阻止后续结算。 */ }
          }
          await options.settleStoppedRun?.(identity, cause)
        },
        diagnose: options.diagnose,
        harness,
        project: event => projectAgentRunEvent(event, options.projection),
      })
    },
  }
}

export interface SqliteAgentRuntimeOptions extends Omit<SqliteAgentPersistenceOptions<CanonicalRunContext>, 'history'>,
  Omit<AgentRuntimeOptions, 'runtime'> {
  history?: Omit<SqliteAgentPersistenceOptions<CanonicalRunContext>['history'], 'writeHistory' | 'applyPreparedContext'>
  runtime: Omit<AgentRuntimeOptions['runtime'], 'store' | 'leases' | 'cancellation'>
  finalEffects?: 'private' | 'group' | 'background'
  sharedHistoryCompaction?: {
    enabled(): Promise<boolean>
    stage(tx: Transaction<Database>, session: number, throughRun: string): Promise<void>
  }
}

/** 本机直连 Harness；调用方提供可信数据、模型、工具和交互端口。 */
export function createSqliteAgentRuntime(options: SqliteAgentRuntimeOptions) {
  const delegated = new WeakSet<CanonicalRunContext>()
  const persistence = createSqliteAgentPersistence<CanonicalRunContext>({
    ...options,
    diagnose: options.diagnose ?? options.runtime.diagnose,
    history: { ...options.history, applyPreparedContext: options.bindings.applySqliteAgentSnapshot,
      projectHistory: projectCanonicalRunHistory,
      writeHistory: async (tx, identity, history, checkpoint, projection) => {
        const target = options.finalEffects
        await options.bindings.writeSqliteAgentHistory(tx, identity, history, checkpoint, projection,
          delegated.has(history.context) ? options.sharedHistoryCompaction?.stage : undefined,
          target ? anchor => stageDesktopFinal(tx, identity, history, checkpoint, target, anchor) : undefined)
      },
    },
  })
  const store: typeof persistence.store = {
    ...persistence.store,
    async prepareFinalHistory(_identity, _lease, history) {
      if (!hasDurableHistoryCompaction(history.context)) return
      if (await options.sharedHistoryCompaction?.enabled().catch(() => false)) {
        delegated.add(history.context)
        return () => { delegated.delete(history.context) }
      }
    },
  }
  const agent = createAgentRuntime({
    observation: options.observation,
    context: {
      ...options.context,
      preparation: { ...options.context.preparation, formatMessageTime: formatAgentHistoryMessageTime },
    },
    runPreparation: options.runPreparation,
    executor: options.executor,
    provider: options.provider,
    runtime: {
      ...options.runtime,
      store,
      leases: persistence.leases,
      cancellation: persistence.cancellation,
      async publish(event, signal) {
        await options.runtime.publish(event, signal)
        await persistence.events.notify(event.identity)
      },
    },
  })
  return { ...agent, service: persistence.createChat(agent.harness) }
}
