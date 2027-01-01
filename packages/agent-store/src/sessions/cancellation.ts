import { sessionDecisionDigest } from '@gugu/agent/sessions/decision'
import { sql, type Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'

type Db = Kysely<Database>

// 来源按会话而非本轮运行匹配，允许后台续跑管理原派单。关联回报不授予停止权。
export function ownsDispatch(source: number, rows: readonly { session_id: number; dispatch: string }[], queued: boolean) {
  const row = rows[0]
  return rows.length === 1 && row?.session_id === source &&
    (row.dispatch === 'queued' || (!queued && row.dispatch === 'started'))
}

export async function ownsSessionDispatch(db: Db, backend: 'sqlite' | 'postgres', owner: string,
  source: number, target: number, run: string, queued: boolean) {
  if (!Number.isSafeInteger(source) || source <= 0 || source === target) return false
  const native = backend === 'sqlite' && source > 2147483647
  const { rows } = await sql<{ session_id: number; dispatch: string }>`
    SELECT d.session_id,d.dispatch FROM agent_inbox_deliveries d
    JOIN agent_sessions t ON t.id=d.target_session_id AND t.user_id=${owner}
    WHERE d.target_session_id=${target} AND d.target_run_id=${run}
      AND ${native ? sql`d.native_owner=${owner}` : sql`EXISTS (
        SELECT 1 FROM agent_sessions s WHERE s.id=d.session_id AND s.user_id=${owner})`}
    LIMIT 2`.execute(db)
  // PostgreSQL 的领取状态由 dispatch 表维护，收据可仍为 queued。
  return ownsDispatch(source, rows, queued)
}

// 与领取共用写事务。保留队首直至确认提交，拒绝、过期或来源运行结束后自动释放。
export async function withdrawalPending(tx: Db, owner: string, target: number, delivery: string) {
  const digest = sessionDecisionDigest(true, { action: 'cancel', session_id: target, run_id: delivery })
  const { rows } = await sql`SELECT 1 FROM desktop_agent_confirmation_intents i
    JOIN agent_run_checkpoints c USING(user_id,session_id,run_id)
    LEFT JOIN agent_interaction_bindings b ON b.user_id=i.user_id AND b.session_id=i.session_id
      AND b.run_id=i.run_id AND b.interaction_id=i.interaction_id
    LEFT JOIN interaction_prompts p ON p.id=b.prompt_id AND p.user_id=i.user_id AND p.session_id=i.session_id
    WHERE i.user_id=${owner} AND i.action='agent_set' AND i.targets_digest=${digest}
      AND i.expires_at>${Date.now()} AND c.status IN ('waiting','running') AND c.phase='tools'
      AND (b.prompt_id IS NULL OR p.status='active' OR i.receipt_id IS NOT NULL)
    LIMIT 1`.execute(tx)
  return rows.length > 0
}

// 调用方在事务内确认目标与版本。领取与撤回竞争时，只有仍在队列里的投递可撤回。
export async function withdrawQueuedDelivery(tx: Db, backend: 'postgres' | 'sqlite', owner: string, id: number, runId: string) {
  if (backend === 'postgres') {
    const locked = await sql`SELECT id FROM agent_sessions WHERE id=${id} AND user_id=${owner} FOR UPDATE`.execute(tx)
    if (!locked.rows.length) return false
    const removed = await sql`UPDATE agent_run_dispatch SET state='done',cancel_requested=true
      WHERE user_id=${owner} AND session_id=${id} AND run_id=${runId}
        AND state='queued' AND NOT cancel_requested AND request_expires_at>clock_timestamp()
      RETURNING run_id`.execute(tx)
    if (!removed.rows.length) return false
    await sql`UPDATE agent_sessions SET pending_message_count=(SELECT count(*) FROM agent_run_dispatch
      WHERE user_id=${owner} AND session_id=${id} AND state='queued') WHERE id=${id} AND user_id=${owner}`.execute(tx)
  }
  const receipt = await sql`UPDATE agent_inbox_deliveries SET dispatch='cancelled'
    WHERE target_session_id=${id} AND target_run_id=${runId} AND dispatch='queued'
      AND EXISTS(SELECT 1 FROM agent_sessions WHERE user_id=${owner} AND id=${id}) RETURNING message_id`.execute(tx)
  if (!receipt.rows.length && backend === 'postgres') throw new Error('排队收据不一致')
  return receipt.rows.length > 0
}
