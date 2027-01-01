import type { Pool } from 'pg'

/** Agent Run 事件与检查点的默认保留期；事件是恢复与审计日志，除当前活跃运行外没有读取路径。 */
export const AGENT_RUN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

/**
 * 清理超过保留期的终态运行检查点；事件与交互收据随检查点外键级联删除。
 * 活跃运行、仍绑定在会话上的运行和租约未过期的运行一律跳过。
 * PostgreSQL 侧的 agent_run_events/agent_run_checkpoints 已有 created_at/updated_at，不需要改表结构。
 */
export async function cleanupExpiredAgentRuns(
  pool: Pick<Pool, 'query'>,
  now: Date,
  retentionMs = AGENT_RUN_RETENTION_MS,
): Promise<number> {
  if (!Number.isSafeInteger(retentionMs) || retentionMs < 0) throw new RangeError('Agent run 保留期时间配置无效')
  const cutoff = new Date(now.getTime() - retentionMs)
  const result = await pool.query(
    `WITH expired AS (
       SELECT c.user_id, c.session_id, c.run_id
       FROM agent_run_checkpoints c
       WHERE c.status IN ('completed','cancelled','failed','unknown')
         AND c.updated_at < $1
         AND NOT EXISTS (SELECT 1 FROM agent_run_leases l
           WHERE l.user_id=c.user_id AND l.session_id=c.session_id AND l.run_id=c.run_id AND l.expires_at > $2)
         AND NOT EXISTS (SELECT 1 FROM agent_sessions s
           WHERE s.id=c.session_id AND s.user_id=c.user_id AND s.active_run_id=c.run_id)
     )
     DELETE FROM agent_run_checkpoints c USING expired e
     WHERE c.user_id=e.user_id AND c.session_id=e.session_id AND c.run_id=e.run_id`,
    [cutoff, now],
  )
  return result.rowCount ?? 0
}
