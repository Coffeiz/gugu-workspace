import { sql, type Kysely } from 'kysely'
import { dataContext } from '@gugu/agent/shared/core-contracts'
import type { Database } from '@gugu/database/schema'
import type { ProviderConfig } from '@gugu/model-gateway/providers'
import type { RunIdentity } from '@gugu/agent/models'
import { desktopSessionDeliveryTarget } from '../../sessions/session-tools.js'
import { withdrawalPending } from '../../sessions/cancellation.js'
import { registerSqliteAgentRun } from './register.js'

export async function saveRunModel(tx: Kysely<Database>, identity: RunIdentity, id: string, config: ProviderConfig) {
  const owner = dataContext(identity.ownerId).ownerId.replaceAll('-','')
  await sql`INSERT INTO desktop_agent_run_models(user_id,session_id,run_id,model_id)
   VALUES(${owner},${identity.sessionId},${identity.runId},${id})`.execute(tx)
  await sql`INSERT INTO desktop_run_reasoning(user_id,session_id,run_id,thinking,effort)
   VALUES(${owner},${identity.sessionId},${identity.runId},${config.thinking??null},${config.reasoning_effort??null})`.execute(tx)
}

type PendingDelivery = { id: number; run_id: string; message_id: number; seq: number }

/** 只在领取事务中写入投递回执与模型绑定。解析模型和创建执行器均在事务之外。 */
export function createSqliteSessionDispatch(db: Kysely<Database>, ownerId: string) {
  const owner = dataContext(ownerId).ownerId.replaceAll('-', '')
  async function resumeConfig(sessionId:number,runId:string,config:ProviderConfig):Promise<ProviderConfig>{
    const {rows:[saved]}=await sql<{thinking:string|null;effort:string|null}>`SELECT thinking,effort FROM desktop_run_reasoning WHERE user_id=${owner} AND session_id=${sessionId} AND run_id=${runId}`.execute(db)
    return saved?{...config,thinking:saved.thinking,reasoning_effort:saved.effort??undefined}:config
  }

  async function runModel(sessionId: number, runId: string) {
    const { rows: [row] } = await sql<{ model_id: string }>`SELECT model_id FROM desktop_agent_run_models
      WHERE user_id=${owner} AND session_id=${sessionId} AND run_id=${runId}`.execute(db)
    return row?.model_id ?? null
  }

  async function requeueUnstartedSessionDeliveries() {
    // 独占恢复时，只重新入队尚未建立检查点的投递。已启动的运行由常规恢复处理。
    await db.transaction().execute(async tx => {
      const { rows } = await sql<{ target_session_id: number; target_run_id: string }>`
        UPDATE agent_inbox_deliveries AS r SET dispatch='queued'
        WHERE r.dispatch='started'
          AND EXISTS (SELECT 1 FROM agent_sessions s WHERE s.user_id=${owner}
            AND s.id=r.target_session_id AND s.active_run_id=r.target_run_id)
          AND NOT EXISTS (SELECT 1 FROM agent_run_checkpoints c WHERE c.user_id=${owner}
            AND c.session_id=r.target_session_id AND c.run_id=r.target_run_id)
          AND NOT EXISTS (SELECT 1 FROM agent_run_controls c WHERE c.user_id=${owner}
            AND c.session_id=r.target_session_id AND c.run_id=r.target_run_id AND c.cancel_requested=1)
        RETURNING target_session_id,target_run_id`.execute(tx)
      for (const row of rows) {
        await sql`DELETE FROM agent_run_admissions WHERE user_id=${owner}
          AND session_id=${row.target_session_id} AND run_id=${row.target_run_id}`.execute(tx)
        await sql`UPDATE agent_sessions SET active_run_id=NULL,execution_state='idle' WHERE user_id=${owner}
          AND id=${row.target_session_id} AND active_run_id=${row.target_run_id}`.execute(tx)
      }
    })
  }

  async function pendingDeliveries() {
    const { rows } = await sql<PendingDelivery>`
      SELECT s.id,r.target_run_id AS run_id,m.id AS message_id,m.message_seq AS seq
      FROM agent_inbox_deliveries r LEFT JOIN agent_sessions src ON src.id=r.session_id
      JOIN agent_sessions s ON s.id=r.target_session_id AND s.user_id=${owner}
      JOIN agent_messages m ON m.id=r.message_id AND m.session_id=s.id AND m.origin='agent'
      WHERE r.dispatch='queued' AND coalesce(src.user_id,r.native_owner)=${owner} AND ${desktopSessionDeliveryTarget}
        AND NOT EXISTS (SELECT 1 FROM agent_inbox_deliveries earlier
          WHERE earlier.target_session_id=s.id AND earlier.dispatch='queued' AND earlier.message_id<r.message_id)
      ORDER BY m.id LIMIT 64`.execute(db)
    return rows
  }

  async function beginDelivery(identity: RunIdentity, row: PendingDelivery, selected: { id: string; config: ProviderConfig },
    now: string, signal: AbortSignal) {
    if (identity.ownerId !== ownerId || identity.sessionId !== String(row.id) || identity.runId !== row.run_id) return false
    return db.transaction().execute(async tx => {
      signal.throwIfAborted()
      const lock = await sql`UPDATE agent_sessions AS s SET execution_state=execution_state
        WHERE id=${row.id} AND user_id=${owner} AND execution_state='idle' AND active_run_id IS NULL
          AND ${desktopSessionDeliveryTarget} RETURNING id`.execute(tx)
      if (!lock.rows.length || await withdrawalPending(tx, owner, row.id, row.run_id)) return false
      const receipt = await sql`UPDATE agent_inbox_deliveries SET dispatch='started'
        WHERE target_session_id=${row.id} AND target_run_id=${row.run_id} AND dispatch='queued'
        RETURNING message_id`.execute(tx)
      if (!receipt.rows.length) return false
      await registerSqliteAgentRun(tx, identity, row.message_id, row.seq, now)
      await saveRunModel(tx,identity,selected.id,selected.config)
      return true
    })
  }

  return { runModel, resumeConfig, requeueUnstartedSessionDeliveries, pendingDeliveries, beginDelivery }
}
