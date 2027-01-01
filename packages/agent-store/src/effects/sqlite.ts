import { observeMilestone } from '@gugu/agent/harness/observation/milestones'
import type { AgentObservationPort } from '@gugu/agent/observation'
import { sql, type Kysely, type Transaction } from 'kysely'
import type { Database } from '@gugu/database/schema'
import type { EffectClaim, EffectKind, EffectQueue } from '@gugu/agent/harness/effects/worker'
import { sqliteAgentRunScope } from '@gugu/agent/harness/persistence/identity'
import type { RunIdentity } from '@gugu/agent/models'
import { dataContext } from '@gugu/agent/shared/core-contracts'

export async function stageBoundWake(tx: Transaction<Database>, identity: RunIdentity) {
  const { owner, session } = sqliteAgentRunScope(identity)
  const { rows } = await sql`SELECT 1 FROM desktop_im_sessions WHERE owner_id=${owner} AND session_id=${session}`.execute(tx)
  if (rows.length) await stageSessionEffect(tx, identity, 'wake_final')
}

export async function stageReflectionJob(tx: Transaction<Database>, identity: RunIdentity,
  userMessageId: number, modelIdentity: string, text: string) {
  const { owner, run, session } = sqliteAgentRunScope(identity)
  await sql`INSERT INTO desktop_agent_reflection_jobs
    (user_id,session_id,run_id,user_message_id,model_identity,assistant_text,status,attempts,created_at_ms)
    VALUES(${owner},${session},${run},${userMessageId},${modelIdentity},${text},'queued',0,${Date.now()})
    ON CONFLICT(user_id,session_id,run_id) DO NOTHING`.execute(tx)
}

/** 复用会话通知表。目标是当前会话的原始入站锚点，每轮每种工作至多一条，不复制正文和凭据。 */
export async function stageSessionEffect(tx: Transaction<Database>, identity: RunIdentity, event: EffectKind, now = Date.now()) {
  const { owner, session, run } = sqliteAgentRunScope(identity)
  const result = await sql`INSERT INTO agent_session_notifications(session_id,delivery_id,event,state,due)
    SELECT id,${run},${event},'pending',${now} FROM agent_sessions
    WHERE user_id=${owner} AND id=${session} AND active_run_id=${run}
    ON CONFLICT(session_id,delivery_id,event) DO NOTHING`.execute(tx)
  return Number(result.numAffectedRows) === 1
}

const LEASE_MS = 120_000
const BACKOFF_MS = [1_000, 10_000, 60_000] as const
const RETAIN_MS = 7 * 86_400_000
interface Row {
  session_id: number
  delivery_id: string
  event: EffectKind
  state: string
  due: number
  created: number | null
}
const pending = sql`('pending','retry1','retry2','retry3','claim1','claim2','claim3','claim4','sending')`

/** 同目标按插入顺序认领，认领代次和到期值一起比较，迟到的回执不能消费新租约。 */
export function createSqliteEffectQueue(db: Kysely<Database>, ownerId: string, now = Date.now, observation?: AgentObservationPort): EffectQueue {
  const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
  const belongs = sql`EXISTS (SELECT 1 FROM agent_sessions s WHERE s.id=n.session_id AND s.user_id=${owner})`
  // 仅观测开启时查询锚点时钟。重试 due 已改为下次领取时间，不能把它当成原始入队时刻。
  const created = observation ? sql`(SELECT c.updated_at_ms FROM agent_run_checkpoints c
    WHERE c.user_id=${owner} AND c.session_id=n.session_id AND c.run_id=n.delivery_id)` : sql`NULL`
  const identityOf = (row: Row) => ({ ownerId, sessionId: String(row.session_id), runId: row.delivery_id })
  let cleanupDue = 0
  function lease(row: Row, attempt: number, until: number): EffectClaim {
    let state = 'claim' + attempt
    async function replace(next: string, due: number) {
      const result = await sql`UPDATE agent_session_notifications AS n SET state=${next},due=${due}
        WHERE session_id=${row.session_id} AND delivery_id=${row.delivery_id} AND event=${row.event}
          AND state=${state} AND due=${until} AND ${belongs}`.execute(db)
      if (Number(result.numAffectedRows) !== 1) return false
      if (next !== 'sending') observeMilestone({ observation }, identityOf(row), 'effects.settled', {
        kind: row.event, attempt, reason: next, ...(next.startsWith('retry') ? { backoff_ms: BACKOFF_MS[attempt - 1] } : {}),
      })
      state = next
      return true
    }
    return {
      identity: identityOf(row),
      event: row.event,
      beginSend: async () => row.event === 'wake_final' && state === 'claim' + attempt && until > now() && replace('sending', until),
      async finish(result) {
        if (state !== 'sending' && state !== 'claim' + attempt) return
        if (result === 'retry' && state === 'sending') result = 'unknown'
        if (result === 'retry' || result === 'unavailable') {
          const delay = BACKOFF_MS[attempt - 1]
          if (delay !== undefined) await replace('retry' + attempt, now() + delay)
          else await replace('failed', now())
        }
        else await replace(result, now())
      },
    }
  }
  return {
    async claim() {
      const notices: (() => void)[] = []
      const claim = await db.transaction().execute(async tx => {
        const at = now()
        if (at >= cleanupDue) {
          // 已确认的旧回执可回收。未知和失败留待核对，删除会话时统一级联。
          await sql`DELETE FROM agent_session_notifications AS n WHERE event IN ('im_reflection','wake_final')
            AND state IN ('accepted','rejected') AND due<${at - RETAIN_MS} AND ${belongs}`.execute(tx)
          cleanupDue = at + 3_600_000
        }
        // 崩溃后分批清理过期租约，每批释放写锁，避免长时间阻塞交互。
        for (let skipped = 0; skipped < 8; skipped++) {
          const { rows: [row] } = await sql<Row>`SELECT n.session_id,n.delivery_id,n.event,n.state,n.due,${created} AS created
            FROM agent_session_notifications n WHERE n.event IN ('im_reflection','wake_final')
              AND n.state IN ${pending} AND ${belongs}
              AND NOT EXISTS (SELECT 1 FROM agent_session_notifications older
                WHERE older.session_id=n.session_id AND older.event=n.event AND older.rowid<n.rowid
                  AND older.state IN ${pending})
            ORDER BY n.due,n.rowid LIMIT 1`.execute(tx)
          if (!row || row.due > at) return { nextDue: row?.due ?? null }
          const attempt = row.state === 'pending' ? 1 : Number(row.state.slice(-1)) + 1
          // 已发出后失联不可再尝试；准备阶段超时可有界重领。
          const next = row.state === 'sending' ? 'unknown' : attempt > 4 ? 'failed' : 'claim' + attempt
          const until = next === 'failed' || next === 'unknown' ? at : at + LEASE_MS
          await sql`UPDATE agent_session_notifications SET state=${next},due=${until}
            WHERE session_id=${row.session_id} AND delivery_id=${row.delivery_id} AND event=${row.event}`.execute(tx)
          const expired = next === 'unknown' || next === 'failed'
          if (observation) {
            const start = row.state === 'pending' ? row.due : row.created
            notices.push(() => observeMilestone({ observation }, identityOf(row), expired ? 'effects.settled' : 'effects.claimed', {
              kind: row.event, attempt: expired ? Math.min(4, attempt) : attempt, reason: next,
              ...(start != null ? { age_ms: Math.max(0, at - start) } : {}),
            }))
          }
          if (!expired) return { work: lease(row, attempt, until) }
        }
        return { nextDue: at }
      })
      // 事务回滚时不能上报认领成功。
      for (const notify of notices) notify()
      return claim
    },
  }
}
