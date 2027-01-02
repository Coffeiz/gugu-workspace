import type { Kysely } from 'kysely'
import type { RunIdentity } from '@gugu/agent/models'
import type { Database } from '../data/schema.js'

type Db = Kysely<Database>
type Dialect = 'sqlite' | 'postgres'

/** 会话领域只接收所需的读写能力。传入事务时，端口必须在同一连接上执行。 */
export interface AdmissionPort {
  createSqliteAgentAdmission(db: Db): {
    requestCancel(owner: string, session: number, run: string): Promise<{ outcome: 'requested' | 'already_completed' }>
    active(owner: string, session: number): Promise<{ identity: RunIdentity | null } | null>
  }
}

export interface DelegationPort {
  readDelegatedPromptBindings(db: Db, backend: Dialect, ownerId: string, sessionId: number): Promise<{
    prompt_id: number
    run_id: string
    authorized: boolean | number
  }[]>
}

export interface InteractionHistoryPort {
  createSqlAgentInteractionHistory(db: Db, backend: Dialect, clock?: () => Date, secret?: string, includeDelegated?: boolean):
    (ownerId: string, sessionId: number, window: {
      restoreActive: boolean
      includeToolName?: boolean
      promptId?: number
      promptIds?: readonly number[]
    }) => Promise<{
      id: number
      kind: string
      title: string
      body: string
      tool_name?: string
      options: { id: string; label: string; token: string }[]
      selection_mode?: string
      secret_fields: unknown[]
      resolved: boolean
      expires_at: string
      allow_text_input: boolean
      custom_input_active: boolean
      questions?: unknown[]
      email_compose?: Record<string, unknown>
    }[]>
}

export interface SessionDecisionPorts extends InteractionHistoryPort {
  ownsSessionDispatch(db: Db, backend: Dialect, owner: string, source: number, target: number, run: string, queued: boolean): Promise<boolean>
  withdrawQueuedDelivery(tx: Db, backend: Dialect, owner: string, id: number, run: string): Promise<boolean>
  readActivity(db: Db, backend: Dialect, owner: string, session: number, phase: string, run?: string):
    Promise<{ run_id: string | null; revision: string; status: string; stale: boolean }>
}
