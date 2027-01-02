import type { TransferDelivery } from './transfer.js'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { sql, type Kysely, type QueryExecutorProvider, type Transaction } from 'kysely'
import { dataContext } from '@gugu/agent/shared/core-contracts'
import { databaseTime, utc } from '@gugu/agent/shared/timestamps'
import type { Database } from '@gugu/database/schema'
import type { RunIdentity } from '@gugu/agent/models'
import type { RunStore } from '@gugu/agent/ports'
import { readDelegatedPromptBindings } from './delegated-bindings.js'
import { delegatedTerminalOutcome } from '@gugu/agent/subagent/runner'
import type { SubagentDialect } from '@gugu/agent/subagent/state/common'
import type { SubagentRunRegistrar } from '@gugu/agent/subagent/state/delivery'
import { assertRunIdentity, createAgentRunCodec } from '@gugu/agent/harness/persistence/codec'
import type { DelegatedAgentOutcome } from '@gugu/agent/subagent/contracts'
import type { SubagentSavedLaunch } from '@gugu/agent/subagent/state/common'

export type SubagentDeliveryRow = {
  child_id: string
  child_run_id: string
  request_digest: string
  status: 'queued' | 'running' | DelegatedAgentOutcome['status']
  updated_at: string
  nonce: Buffer | null
  payload: Buffer | null
  consumed_checkpoint_version?: number | string | null
}

function scope(parent: RunIdentity) {
  assertRunIdentity(parent)
  return sql`owner_id=${parent.ownerId} AND parent_session_id=${parent.sessionId} AND parent_run_id=${parent.runId}`
}

const reference = 'subagent:final:v1'
const stableChildCollision = Symbol('子会话短 ID 冲突')
const launchReference = 'subagent:launch:v1'
type SavedLaunch = SubagentSavedLaunch
const deliveryIdentity = (parent: RunIdentity, childRunId: string) => ({
  ...parent, runId: createHash('sha256').update(JSON.stringify([parent.runId, childRunId])).digest('hex'),
})

export function createSubagentOutcomeEncoder(secret: string) {
  const codec = createAgentRunCodec(secret)
  return (parent: RunIdentity, childRunId: string, outcome: DelegatedAgentOutcome) =>
    codec.encryptContinuation(deliveryIdentity(parent, childRunId), reference, outcome)
}

export function createSubagentOutcomeDecoder(secret: string) {
  const codec = createAgentRunCodec(secret)
  return (parent: RunIdentity, row: Pick<SubagentDeliveryRow, 'child_id' | 'child_run_id' | 'status' | 'nonce' | 'payload'>) => {
    if (!row.nonce || !row.payload) return null
    const outcome = codec.decryptContinuation<DelegatedAgentOutcome>(deliveryIdentity(parent, row.child_run_id), reference, row.nonce, row.payload)
    if (outcome.status !== row.status) throw new Error('子运行终态与交付记录不匹配')
    return { childId: row.child_id.slice(0, 8), ...outcome }
  }
}

/** 子执行在持有租约并提交运行态后才从队列进入执行中。 */
export async function markSubagentExecutionRunning(tx: Kysely<Database>, identity: RunIdentity, now: string) {
  assertRunIdentity(identity)
  await sql`UPDATE agent_subagent_deliveries SET status='running',updated_at=${now}
    WHERE owner_id=${identity.ownerId} AND child_run_id=${identity.runId} AND status='queued'
      AND EXISTS (SELECT 1 FROM agent_subagent_executions
        WHERE child_run_id=${identity.runId} AND child_session_id=${Number(identity.sessionId)})`.execute(tx)
}

/** 共用两端数据库的加密交付记录。调用方须先核验父 Run 授权。 */
export function createSubagentDeliveryStore(db: Kysely<Database>, secret: string, now: () => string = () => new Date().toISOString(),
  sessionBackend: SubagentDialect, registerRun?: SubagentRunRegistrar<Transaction<Database>>) {
  const codec = createAgentRunCodec(secret)
  const decode = createSubagentOutcomeDecoder(secret)
  const encode = createSubagentOutcomeEncoder(secret)

  async function read(parent: RunIdentity, childId: string, runId?: string) {
    const { rows: [row] } = await sql<SubagentDeliveryRow>`SELECT child_id,child_run_id,request_digest,status,updated_at,nonce,payload,consumed_checkpoint_version
      FROM agent_subagent_deliveries WHERE ${scope(parent)}
        AND ${runId ? sql`substr(child_id,1,8)=${childId} AND child_run_id=${runId}` : sql`child_id=${childId}`}`.execute(db)
    if (!row) return null
    const outcome = decode(parent, row)
    return { childId: row.child_id.slice(0, 8), runId: row.child_run_id, status: row.status, updatedAt: row.updated_at,
      consumed: row.consumed_checkpoint_version != null, outcome }
  }

  function sessionOwner(parent: RunIdentity) {
    const owner = dataContext(parent.ownerId).ownerId
    return sessionBackend === 'sqlite' ? owner.replaceAll('-', '') : owner
  }

  /** 父会话的确认入口只按可信派单和实际等待状态解析执行者。 */
  async function findWaitingInteraction(parent: RunIdentity, promptId: number, reader = db) {
    assertRunIdentity(parent)
    if (!Number.isSafeInteger(promptId) || promptId < 1) return null
    const [child] = await readDelegatedPromptBindings(reader, sessionBackend, parent.ownerId, Number(parent.sessionId),
      { parentRunId: parent.runId, promptId })
    return child?.authorized ? {
      identity: { ownerId: parent.ownerId, sessionId: String(child.child_session_id), runId: child.child_run_id },
      interactionId: child.interaction_id,
    } : null
  }

  /** 执行会话保留原绑定，父会话只用此坐标刷新交互卡。 */
  async function interactionPrompt(child: RunIdentity, interactionId: string) {
    const { rows: [row] } = await sql<{ id: number; status: string; expires_at: Date | string }>`
      SELECT p.id,p.status,p.expires_at FROM agent_interaction_bindings b
      JOIN interaction_prompts p ON p.id=b.prompt_id AND p.user_id=b.user_id AND p.session_id=b.session_id
      WHERE b.user_id=${sessionOwner(child)} AND b.session_id=${child.sessionId}
        AND b.run_id=${child.runId} AND b.interaction_id=${interactionId}
    `.execute(db)
    return row
  }

  async function bindChildSession(tx: Transaction<Database>, parent: RunIdentity, childId: string, runId: string, updatedAt: string) {
    const owner = sessionOwner(parent)
    const parentId = Number(parent.sessionId)
    const time = databaseTime(utc(updatedAt), sessionBackend)
    const locked = sessionBackend === 'postgres' ? sql`true` : sql`1`
    const imParent = sessionBackend === 'postgres' ? sql`OR EXISTS (
      SELECT 1 FROM gugu_im_inbound_receipts r WHERE r.user_id=agent_sessions.user_id
        AND r.session_id=agent_sessions.id AND r.run_id=${parent.runId}
        AND r.platform=agent_sessions.source AND r.state='dispatched'
    )` : sql``
    const { rows: [session] } = await sql<{ id: number }>`
      INSERT INTO agent_sessions (user_id,title,title_locked,summary,source,context_epoch,last_message_seq,created_at,updated_at)
      SELECT user_id,'内部搜索任务',${locked},'','subagent',1,0,${time},${time}
      FROM agent_sessions WHERE id=${parentId} AND user_id=${owner} AND (source IS NULL OR source='web' ${imParent})
      RETURNING id`.execute(tx)
    if (!session) throw new Error('父运行会话不可用')
    const inserted = await sql`INSERT INTO agent_subagent_bindings
      (owner_id,parent_session_id,child_id,child_session_id,current_run_id)
      VALUES(${parent.ownerId},${parent.sessionId},${childId},${session.id},${runId})
      ON CONFLICT(owner_id,parent_session_id,child_id) DO NOTHING RETURNING child_id`.execute(tx)
    if (!inserted.rows.length) throw stableChildCollision
    return session.id
  }

  async function saveExecution(tx: Transaction<Database>, parent: RunIdentity, sessionId: number, runId: string, launch: SavedLaunch) {
    const storedLaunch: SavedLaunch = { ...launch, createdAt: launch.createdAt ?? now() }
    const { nonce, payload } = codec.encryptContinuation(deliveryIdentity(parent, runId), launchReference, storedLaunch)
    await sql`INSERT INTO agent_subagent_executions (child_run_id,child_session_id,nonce,payload)
      VALUES(${runId},${sessionId},${nonce},${payload})`.execute(tx)
    if (sessionBackend === 'sqlite' && !registerRun) throw new Error('缺少 SQLite 子运行准入登记')
    await registerRun?.(tx, { ownerId: parent.ownerId, sessionId: String(sessionId), runId })
  }

  async function complete(parent: RunIdentity, childRunId: string, outcome: DelegatedAgentOutcome) {
    const { nonce, payload } = encode(parent, childRunId, outcome)
    const settle = async (tx: Kysely<Database>) => {
      const result = await sql`UPDATE agent_subagent_deliveries SET status=${outcome.status},updated_at=${now()},nonce=${nonce},payload=${payload}
        WHERE ${scope(parent)} AND child_run_id=${childRunId} AND status IN ('queued','running') RETURNING child_id`.execute(tx)
      if (result.rows.length && sessionBackend === 'sqlite') await sql`
        UPDATE agent_sessions SET active_run_id=NULL,execution_state='idle'
        WHERE user_id=${sessionOwner(parent)} AND source='subagent' AND active_run_id=${childRunId}`.execute(tx)
      return result.rows.length === 1
    }
    return sessionBackend === 'sqlite' ? db.transaction().execute(settle) : settle(db)
  }

  async function resolveChildSession(caller: RunIdentity, childId: string) {
    assertRunIdentity(caller)
    const { rows: [row] } = await sql<{ parent_run_id: string; child_id: string }>`
      SELECT d.parent_run_id,d.child_id
      FROM agent_subagent_bindings c
      JOIN agent_subagent_deliveries d ON d.child_run_id=c.current_run_id
        AND d.owner_id=c.owner_id AND d.parent_session_id=c.parent_session_id
      WHERE c.owner_id=${caller.ownerId} AND c.parent_session_id=${caller.sessionId}
        AND c.child_id=${childId}`.execute(db)
    if (!row) return null
    const parent = { ...caller, runId: row.parent_run_id }
    const delivery = await read(parent, row.child_id)
    return delivery ? { parent, delivery: { ...delivery, childId } } : null
  }

  async function readLaunch(parent: RunIdentity, runId: string, includeTerminal = false): Promise<SavedLaunch | null> {
    const { rows: [row] } = await sql<{ nonce: Buffer; payload: Buffer; child_id: string }>`
      SELECT launch.nonce,launch.payload,agent_subagent_deliveries.child_id
      FROM agent_subagent_executions launch
      JOIN agent_subagent_deliveries USING(child_run_id)
      WHERE ${scope(parent)} AND child_run_id=${runId} AND launch.payload IS NOT NULL AND (${includeTerminal ? 1 : 0}=1 OR status IN ('queued','running'))`.execute(db)
    if (!row) return null
    const launch = codec.decryptContinuation<SavedLaunch>(deliveryIdentity(parent, runId), launchReference, row.nonce, row.payload)
    return { ...launch, childId: row.child_id.slice(0, 8) }
  }

  async function resolveWaitTarget(caller: RunIdentity, childId: string, runId?: string) {
    const childSession = await resolveChildSession(caller, childId)
    if (runId && runId !== childSession?.delivery.runId) {
      if (!childSession) return null
      // 只回查原绑定子会话内的已结束执行，不能凭一个运行号访问兄弟任务。
      const { rows: [row] } = await sql<{ parent_run_id: string; child_id: string }>`SELECT d.parent_run_id,d.child_id
        FROM agent_subagent_deliveries d JOIN agent_subagent_executions e USING(child_run_id)
        JOIN agent_subagent_bindings b ON b.child_session_id=e.child_session_id AND b.owner_id=d.owner_id
          AND b.parent_session_id=d.parent_session_id
        WHERE d.owner_id=${caller.ownerId} AND d.parent_session_id=${caller.sessionId}
          AND b.child_id=${childId} AND d.child_run_id=${runId} AND d.payload IS NOT NULL`.execute(db)
      if (!row) return null
      const parent = { ...caller, runId: row.parent_run_id }
      const delivery = await read(parent, row.child_id)
      return delivery?.outcome ? { parent, delivery } : null
    }
    if (!childSession) {
      const local = await read(caller, childId)
      return local ? { parent: caller, delivery: local } : null
    }
    if (childSession.parent.runId === caller.runId || childSession.delivery.outcome) return childSession
    const launch = await readLaunch(childSession.parent, childSession.delivery.runId, true)
    return launch?.input.allowBackgroundReport ? childSession : null
  }

  async function lookupChildExecution(parent: RunIdentity, runId: string): Promise<RunIdentity | null> {
    const { rows: [row] } = await sql<{ id: number }>`
      SELECT child.id
      FROM agent_subagent_deliveries
      JOIN agent_subagent_executions USING(child_run_id)
      JOIN agent_sessions child ON child.id=child_session_id
      WHERE ${scope(parent)} AND child_run_id=${runId}
        AND child.user_id=${sessionOwner(parent)} AND child.source='subagent'`.execute(db)
    return row ? { ownerId: parent.ownerId, sessionId: String(row.id), runId } : null
  }
  return {
    findWaitingInteraction,
    interactionPrompt,
    read,
    async readOutcomeByExecution(recipient: RunIdentity, childRunId: string, childId: string) {
      assertRunIdentity(recipient)
      const { rows: [row] } = await sql<SubagentDeliveryRow & { parent_run_id: string }>`
        SELECT parent_run_id,child_id,child_run_id,status,nonce,payload
        FROM agent_subagent_deliveries WHERE owner_id=${recipient.ownerId}
          AND parent_session_id=${recipient.sessionId} AND child_run_id=${childRunId} AND substr(child_id,1,8)=${childId}`.execute(db)
      return row ? decode({ ...recipient, runId: row.parent_run_id }, row) : null
    },
    resolveChildSession,
    resolveWaitTarget,
    async readBackgroundWaitTarget(caller: RunIdentity, childId: string, runId?: string) {
      const target = await resolveWaitTarget(caller, childId)
      const status = target?.delivery.status
      if (!target || (runId && runId !== target.delivery.runId) || (status !== 'queued' && status !== 'running')) return null
      const { rows: [row] } = await sql<{ child_id: string }>`SELECT child_id FROM agent_subagent_deliveries
        WHERE ${scope(target.parent)} AND child_run_id=${target.delivery.runId}`.execute(db)
      return row ? { parentRunId: target.parent.runId, status, ...(row.child_id !== childId && { deliveryKey: row.child_id }) } : null
    },
    async listChildSessions(caller: RunIdentity, limit = 32, after?: { updatedAt: string; childId: string }) {
      assertRunIdentity(caller)
      const { rows } = await sql<SubagentDeliveryRow & { parent_run_id: string }>`
        SELECT c.child_id,d.child_run_id,d.status,d.updated_at,d.parent_run_id
        FROM agent_subagent_bindings c
        JOIN agent_subagent_deliveries d ON d.child_run_id=c.current_run_id
          AND d.owner_id=c.owner_id AND d.parent_session_id=c.parent_session_id
        WHERE c.owner_id=${caller.ownerId} AND c.parent_session_id=${caller.sessionId}
          ${after ? sql`AND (d.updated_at < ${after.updatedAt} OR (d.updated_at = ${after.updatedAt} AND c.child_id > ${after.childId}))` : sql``}
        ORDER BY d.updated_at DESC,c.child_id LIMIT ${limit}`.execute(db)
      return rows.map(row => ({ parentRunId: row.parent_run_id, childId: row.child_id.slice(0, 8), runId: row.child_run_id, status: row.status, updatedAt: row.updated_at }))
    },
    async listChildRuns(origin: RunIdentity, childId: string, runId: string) {
      assertRunIdentity(origin)
      const execution = await lookupChildExecution(origin, runId)
      const { rows } = await sql<{parent_run_id:string; child_run_id:string; updated_at:string}>`
        SELECT d.parent_run_id,d.child_run_id,d.updated_at FROM agent_subagent_deliveries d
        WHERE d.owner_id=${origin.ownerId} AND d.parent_session_id=${origin.sessionId} AND substr(d.child_id,1,8)=${childId}
        ${execution ? sql`AND EXISTS (SELECT 1 FROM agent_subagent_executions e
          WHERE e.child_run_id=d.child_run_id AND e.child_session_id=${Number(execution.sessionId)})` : sql`AND d.parent_run_id=${origin.runId} AND d.child_run_id=${runId}`}
        ORDER BY d.updated_at,d.child_run_id`.execute(db)
      return rows.map(row => ({ parent: { ...origin, runId: row.parent_run_id }, runId: row.child_run_id, updatedAt: row.updated_at }))
    },
    async list(parent: RunIdentity) {
      const { rows } = await sql<SubagentDeliveryRow>`SELECT child_id,child_run_id,status,updated_at
        FROM agent_subagent_deliveries WHERE ${scope(parent)} ORDER BY updated_at DESC,child_id LIMIT 32`.execute(db)
      return rows.map(row => ({ parentRunId: parent.runId, childId: row.child_id.slice(0, 8), runId: row.child_run_id, status: row.status, updatedAt: row.updated_at }))
    },
    async activeExecutions(parent: RunIdentity): Promise<RunIdentity[]> {
      assertRunIdentity(parent)
      const { rows } = await sql<{ child_session_id: number; child_run_id: string }>`
        SELECT e.child_session_id,e.child_run_id
        FROM agent_subagent_deliveries d JOIN agent_subagent_executions e USING(child_run_id)
        JOIN agent_sessions child ON child.id=e.child_session_id
        WHERE d.owner_id=${parent.ownerId} AND d.parent_session_id=${parent.sessionId}
          AND d.parent_run_id=${parent.runId} AND d.status IN ('queued','running')
          AND child.user_id=${sessionOwner(parent)} AND child.source='subagent'`.execute(db)
      return rows.map(row => ({ ownerId: parent.ownerId, sessionId: String(row.child_session_id), runId: row.child_run_id }))
    },
    async hasPending(parent: RunIdentity, excluded: readonly string[] = []) {
      const { rows } = await sql`SELECT 1 FROM agent_subagent_deliveries
        WHERE ${scope(parent)} AND status IN ('queued','running')
          ${excluded.length ? sql`AND substr(child_id,1,8) NOT IN (${sql.join(excluded)})` : sql``} LIMIT 1`.execute(db)
      return rows.length > 0
    },
    async isPending(parent: RunIdentity, childId: string, runId?: string) {
      const { rows } = await sql`SELECT 1 FROM agent_subagent_deliveries
        WHERE ${scope(parent)} AND substr(child_id,1,8)=${childId} ${runId ? sql`AND child_run_id=${runId}` : sql``} AND status IN ('queued','running')`.execute(db)
      return rows.length > 0
    },
    childIdentity: lookupChildExecution,
    async pending(parent: RunIdentity) {
      assertRunIdentity(parent)
      const { rows } = await sql<SubagentDeliveryRow & { parent_run_id: string }>`
        SELECT parent_run_id,child_id,child_run_id,status,nonce,payload
        FROM agent_subagent_deliveries WHERE owner_id=${parent.ownerId} AND parent_session_id=${parent.sessionId}
          AND payload IS NOT NULL AND consumed_checkpoint_version IS NULL
        ORDER BY updated_at,child_run_id LIMIT 16`.execute(db)
      return rows.flatMap(row => {
        const outcome = decode({ ...parent, runId: row.parent_run_id }, row)
        return outcome ? [{ ...outcome, deliveryRunId: row.child_run_id }] : []
      })
    },
    readLaunch,
    async continueChildSession(parent: RunIdentity, childId: string, callId: string, launch: SavedLaunch, transfer?: TransferDelivery, expectedRunId?: string) {
      assertRunIdentity(parent)
      const receipt = `continue:${callId}`
      const requestDigest = createHmac('sha256', secret).update('subagent:continue:v1\0')
        .update(JSON.stringify([childId, launch.input.task, ...(transfer ? [transfer.digest] : [])])).digest('hex')
      return db.transaction().execute(async tx => {
        const { rows: [head] } = await sql<{ current_run_id: string; child_session_id: number }>`
          SELECT c.current_run_id,c.child_session_id FROM agent_subagent_bindings c
          WHERE c.owner_id=${parent.ownerId} AND c.parent_session_id=${parent.sessionId} AND c.child_id=${childId}
          ${sessionBackend === 'postgres' ? sql`FOR UPDATE` : sql``}`.execute(tx)
        if (!head) return null
        const { rows: [prior] } = await sql<{ child_run_id: string; request_digest: string }>`
          SELECT child_run_id,request_digest FROM agent_subagent_deliveries
          WHERE ${scope(parent)} AND call_id=${receipt}`.execute(tx)
        if (prior) {
          if (prior.request_digest !== requestDigest) throw new Error('子会话续跑回执与请求不匹配')
          return { runId: prior.child_run_id, created: false }
        }
        if (expectedRunId && head.current_run_id !== expectedRunId) throw new Error('子会话执行已变更')
        const { rows: [previous] } = await sql<{ occupied: boolean | number; status: string }>`
          SELECT EXISTS(SELECT 1 FROM agent_subagent_deliveries WHERE ${scope(parent)} AND child_id=${childId}) AS occupied,
            status FROM agent_subagent_deliveries
          WHERE owner_id=${parent.ownerId} AND parent_session_id=${parent.sessionId}
            AND child_run_id=${head.current_run_id}`.execute(tx)
        if (!previous || !['completed', 'partial'].includes(previous.status)) return null
        // 会话短号保持不变。等待表以父运行和交付键作外键，同轮续聊必须保留每次执行的独立键。
        const runId = randomUUID()
        const deliveryKey = previous.occupied ? childId + ':' + runId : childId
        const inserted = await sql`INSERT INTO agent_subagent_deliveries
          (owner_id,parent_session_id,parent_run_id,call_id,child_id,child_run_id,request_digest,status,updated_at)
          VALUES(${parent.ownerId},${parent.sessionId},${parent.runId},${receipt},${deliveryKey},${runId},${requestDigest},'queued',${now()})
          ON CONFLICT DO NOTHING RETURNING child_run_id`.execute(tx)
        if (!inserted.rows.length) return null
        if (transfer) launch.input.files = await transfer.save(tx, {
          ownerId: parent.ownerId, sessionId: String(head.child_session_id), runId,
        })
        await saveExecution(tx, parent, head.child_session_id, runId,
          { ...launch, childId, previousRunId: head.current_run_id })
        await sql`UPDATE agent_subagent_bindings SET current_run_id=${runId}
          WHERE owner_id=${parent.ownerId} AND parent_session_id=${parent.sessionId}
            AND child_id=${childId} AND current_run_id=${head.current_run_id}`.execute(tx)
        return { runId, created: true }
      })
    },
    async admit(parent: RunIdentity, callId: string, request: string, launch: SavedLaunch) {
      scope(parent)
      const requestDigest = createHmac('sha256', secret).update('subagent:admission:v1\0').update(request).digest('hex')
      for (;;) {
        const runId = randomUUID()
        const childId = runId.slice(0, 8), updatedAt = now()
        const created = await db.transaction().execute(async tx => {
          const result = await sql`INSERT INTO agent_subagent_deliveries
          (owner_id,parent_session_id,parent_run_id,call_id,child_id,child_run_id,request_digest,status,updated_at)
          VALUES(${parent.ownerId},${parent.sessionId},${parent.runId},${callId},${childId},${runId},${requestDigest},'queued',${updatedAt})
          ON CONFLICT DO NOTHING RETURNING child_id`.execute(tx)
          if (!result.rows.length) return false
          const sessionId = await bindChildSession(tx, parent, childId, runId, updatedAt)
          await saveExecution(tx, parent, sessionId, runId, launch)
          return true
        }).catch(error => {
          if (error === stableChildCollision) return false
          throw error
        })
        if (created) return { childId, runId, status: 'queued' as const, updatedAt, created: true }
        const { rows: [row] } = await sql<SubagentDeliveryRow>`SELECT child_id,child_run_id,request_digest,status,updated_at
          FROM agent_subagent_deliveries WHERE ${scope(parent)} AND call_id=${callId}`.execute(db)
        if (!row) continue // 短 ID 碰撞时生成新的 UUID。
        if (row.request_digest !== requestDigest) throw new Error('子运行派单回执与请求不匹配')
        return { childId: row.child_id, runId: row.child_run_id, status: row.status, updatedAt: row.updated_at, created: false }
      }
    },
    async commitTerminal(tx: QueryExecutorProvider, child: RunIdentity, parent: RunIdentity, outcome: DelegatedAgentOutcome) {
      assertRunIdentity(child)
      if (parent.ownerId !== child.ownerId) return false
      const { nonce, payload } = encode(parent, child.runId, outcome)
      const result = await sql`UPDATE agent_subagent_deliveries
        SET status=${outcome.status},updated_at=${now()},nonce=${nonce},payload=${payload}
        WHERE ${scope(parent)} AND child_run_id=${child.runId} AND status IN ('queued','running')
          AND EXISTS(SELECT 1 FROM agent_subagent_executions s
            WHERE s.child_run_id=${child.runId} AND s.child_session_id=${Number(child.sessionId)})
        RETURNING child_id`.execute(tx)
      return result.rows.length === 1
    },
    complete,
    async repairTerminalDeliveries(store: Pick<RunStore<unknown>, 'read'>, ownerId?: string) {
      let cursor = ''
      for (;;) {
        const owner = ownerId ? sql`AND delivery.owner_id=${ownerId}` : sql``
        const { rows } = await sql<{ owner_id: string; parent_session_id: string; parent_run_id: string; child_run_id: string; child_session_id: number }>`
          SELECT delivery.owner_id,delivery.parent_session_id,delivery.parent_run_id,mapping.child_run_id,mapping.child_session_id
          FROM agent_subagent_executions mapping
          JOIN agent_subagent_deliveries delivery USING(child_run_id)
          JOIN agent_run_checkpoints checkpoint ON checkpoint.session_id=mapping.child_session_id AND checkpoint.run_id=mapping.child_run_id
          WHERE mapping.child_run_id>${cursor} AND delivery.status IN ('queued','running')
            AND replace(CAST(checkpoint.user_id AS TEXT),'-','')=replace(delivery.owner_id,'-','')
            AND checkpoint.status IN ('completed','cancelled','failed','unknown') ${owner}
          ORDER BY mapping.child_run_id LIMIT 64`.execute(db)
        if (!rows.length) return
        for (const row of rows) {
          const parent = { ownerId: row.owner_id, sessionId: row.parent_session_id, runId: row.parent_run_id }
          const checkpoint = await store.read({ ownerId: row.owner_id, sessionId: String(row.child_session_id), runId: row.child_run_id })
          const outcome = checkpoint && delegatedTerminalOutcome(checkpoint)
          if (outcome) await complete(parent, row.child_run_id, outcome)
        }
        cursor = rows.at(-1)!.child_run_id
      }
    },
    /** 由父会话保留策略提供已过期的父运行及其确认安全的保存版本。 */
    async pruneConsumed(tx: QueryExecutorProvider, parent: RunIdentity, throughCheckpointVersion: number) {
      if (!Number.isSafeInteger(throughCheckpointVersion) || throughCheckpointVersion < 1)
        throw new TypeError('父运行清理版本无效')
      const result = await sql`DELETE FROM agent_subagent_deliveries
        WHERE ${scope(parent)} AND consumed_checkpoint_version<=${throughCheckpointVersion} RETURNING child_id`.execute(tx)
      return result.rows.length
    },
    async setChildWait(tx: QueryExecutorProvider, parent: RunIdentity, childId: string | null, deadline: number | null) {
      if (childId === null) {
        await sql`DELETE FROM agent_subagent_waits WHERE ${scope(parent)}`.execute(tx)
        return
      }
      const postgres = sessionBackend === 'postgres'
      await sql`INSERT INTO agent_subagent_waits(owner_id,parent_session_id,parent_run_id,child_id
          ${postgres ? sql`,deadline_ms` : sql``})
        SELECT owner_id,parent_session_id,parent_run_id,child_id ${postgres ? sql`,${deadline}` : sql``}
        FROM agent_subagent_deliveries WHERE ${scope(parent)} AND substr(child_id,1,8)=${childId}
        ORDER BY CASE WHEN status IN ('queued','running') THEN 0 ELSE 1 END, updated_at DESC,child_id DESC LIMIT 1
        ON CONFLICT(owner_id,parent_session_id,parent_run_id) DO UPDATE SET child_id=excluded.child_id
          ${postgres ? sql`,deadline_ms=excluded.deadline_ms` : sql``}`.execute(tx)
    },
    /** 必须与父运行检查点同事务。任一条冲突时由调用方回滚整个检查点。 */
    async markConsumedBatch(tx: QueryExecutorProvider, parent: RunIdentity, ids: readonly string[], checkpointVersion: number) {
      const unique = [...new Set(ids)]
      if (!unique.length) return true
      if (!Number.isSafeInteger(checkpointVersion) || checkpointVersion < 1) throw new TypeError('父运行保存版本无效')
      if (sessionBackend === 'postgres') {
        const result = await sql`UPDATE agent_subagent_deliveries
          SET consumed_checkpoint_version=coalesce(consumed_checkpoint_version,${checkpointVersion})
          WHERE owner_id=${parent.ownerId} AND parent_session_id=${parent.sessionId} AND payload IS NOT NULL
            AND ((parent_run_id=${parent.runId} AND child_id=ANY(${unique}::text[]))
              OR (consumed_checkpoint_version IS NULL AND ('run:' || child_run_id)=ANY(${unique}::text[])))
          RETURNING child_id`.execute(tx)
        return result.rows.length === unique.length
      }
      for (const childId of unique) {
        const selected = childId.startsWith('run:')
          ? sql`owner_id=${parent.ownerId} AND parent_session_id=${parent.sessionId}
              AND child_run_id=${childId.slice(4)} AND consumed_checkpoint_version IS NULL`
          : sql`${scope(parent)} AND child_id=${childId}`
        const result = await sql`UPDATE agent_subagent_deliveries
          SET consumed_checkpoint_version=coalesce(consumed_checkpoint_version,${checkpointVersion})
          WHERE ${selected} AND payload IS NOT NULL RETURNING child_id`.execute(tx)
        if (result.rows.length !== 1) return false
      }
      return true
    },
  }
}
