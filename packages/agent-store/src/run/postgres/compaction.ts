import type { Pool, PoolClient } from 'pg'
import type { RunIdentity } from '@gugu/agent/models'

/** 压缩借用会话租约，不能抢占活跃模型。申请、锁定和释放均在调用方的事务内。 */
export async function claimCompactionLocked(client: PoolClient, identity: RunIdentity, token: string, ttl: number) {
  const lease = await client.query<{ fence: string }>(`INSERT INTO agent_run_leases(user_id,session_id,run_id,token,fence,expires_at,created_at,updated_at)
    VALUES($1,$2,$3,$4,1,clock_timestamp()+($5*interval '1 millisecond'),clock_timestamp(),clock_timestamp())
    ON CONFLICT(user_id,session_id) DO UPDATE SET run_id=EXCLUDED.run_id,token=EXCLUDED.token,
      fence=agent_run_leases.fence+1,expires_at=EXCLUDED.expires_at,updated_at=clock_timestamp()
    WHERE agent_run_leases.expires_at<=clock_timestamp() RETURNING fence::text`,
    [identity.ownerId, identity.sessionId, identity.runId, token, ttl])
  return lease.rows[0]?.fence ?? null
}

export function compactionLease(identity: RunIdentity, token: string, fence: string) {
  const args = [identity.ownerId, identity.sessionId, identity.runId, token, fence]
  return {
    async current(client: PoolClient) {
      const result = await client.query(`SELECT 1 FROM agent_run_leases l
        JOIN agent_sessions s ON s.user_id=l.user_id AND s.id=l.session_id
        WHERE l.user_id=$1 AND l.session_id=$2 AND l.run_id=$3 AND l.token=$4 AND l.fence=$5
          AND l.expires_at>clock_timestamp() AND s.active_run_id=l.run_id AND s.execution_state='baseline_updating'`, args)
      return result.rowCount === 1
    },
    async renew(pool: Pick<Pool, 'query'>, ttl: number) {
      const result = await pool.query(`UPDATE agent_run_leases SET expires_at=clock_timestamp()+($6*interval '1 millisecond'),updated_at=clock_timestamp()
        WHERE user_id=$1 AND session_id=$2 AND run_id=$3 AND token=$4 AND fence=$5 AND expires_at>clock_timestamp() RETURNING fence`, [...args, ttl])
      return result.rowCount === 1
    },
    async lock(client: PoolClient) {
      const result = await client.query(`SELECT 1 FROM agent_run_leases WHERE user_id=$1 AND session_id=$2 AND run_id=$3
        AND token=$4 AND fence=$5 AND expires_at>clock_timestamp() FOR UPDATE`, args)
      return result.rowCount === 1
    },
    async release(client: PoolClient) {
      const result = await client.query(`UPDATE agent_run_leases SET expires_at=clock_timestamp(),updated_at=clock_timestamp()
        WHERE user_id=$1 AND session_id=$2 AND run_id=$3 AND token=$4 AND fence=$5 RETURNING run_id`, args)
      return result.rowCount === 1
    },
  }
}
