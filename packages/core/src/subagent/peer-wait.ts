import { waitState } from '@gugu/agent/tools/agents/wait'
import { deliveryPhase } from '../sessions/activity.js'
import { PostgresAdapter, sql, type Kysely } from 'kysely'
import type { Database } from '../data/schema.js'
import type { RunIdentity, PeerWait } from '@gugu/agent/models'

type Db = Kysely<Database>
type Row = {
  owner_id: string
  source_id: number
  source_run: string
  call_id: string
  wait_id: string
  refs: string
  deadline_ms: string | number
}
type Ref = PeerWait['targets'][number]

export async function registerPeerWait(tx: Db, identity: RunIdentity, wait: PeerWait) {
  const { toolCallId, waitId, deadlineMs, targets, mode, onInteraction } = wait
  // 先取得写锁再读图。SQLite 的首条写操作串行化登记，PG 按所有者串行化。
  const owner = identity.ownerId.replaceAll('-', '')
  if (tx.getExecutor().adapter instanceof PostgresAdapter)
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${'peer-wait:' + owner},0))`.execute(tx)
  const { rows: inserted } = await sql`INSERT INTO agent_peer_waits(owner_id,source_id,source_run,call_id,wait_id,refs,deadline_ms,check_ms)
    VALUES(${identity.ownerId},${Number(identity.sessionId)},${identity.runId},${toolCallId},${waitId},
      ${JSON.stringify({ targets, mode, onInteraction })},${deadlineMs},0)
    ON CONFLICT(owner_id,source_id,source_run,call_id) DO NOTHING RETURNING wait_id`.execute(tx)
  if (!inserted.length) return
  const { rows } = await sql<Pick<Row, 'source_id' | 'refs'>>`
    SELECT source_id,refs FROM agent_peer_waits WHERE resolution IS NULL
    AND replace(owner_id,'-','')=${owner} AND deadline_ms>${Date.now()} AND wait_id<>${waitId}`.execute(tx)
  const edges = new Map<string, string[]>()
  for (const row of rows) {
    const group = JSON.parse(row.refs) as PeerWait & { cycle?: boolean }
    if (group.cycle) continue
    const source = 'session:' + row.source_id
    const outgoing = edges.get(source) ?? []
    outgoing.push(...group.targets.map(t => t.target))
    edges.set(source, outgoing)
  }
  const pending: string[] = targets.map(t => t.target)
  const seen = new Set<string>()
  while (pending.length) {
    const node = pending.pop()!
    if (node === 'session:' + identity.sessionId) {
      // 父运行已进入收尾事务，不能抛错回滚父运行。取消新增依赖，由收件箱回报一次。
      await sql`UPDATE agent_peer_waits SET refs=${JSON.stringify({ targets, mode, onInteraction, cycle: true })}
        WHERE wait_id=${waitId}`.execute(tx)
      return
    }
    if (seen.has(node)) continue
    seen.add(node)
    pending.push(...(edges.get(node) ?? []))
  }
}

// 只观察注册时核验的那一次执行。替换、删除或撤权不得跟随到新运行。
async function inspect(tx: Db, owner: string, ref: Ref) {
  const id = Number(ref.target.slice(8))
  const backend = tx.getExecutor().adapter instanceof PostgresAdapter ? 'postgres' : 'sqlite'
  const key = backend === 'postgres' ? owner : owner.replaceAll('-', '')
  const run = ref.run_id ?? ref.delivery_id
  if (!run) return { ...ref, status: 'unknown' }
  const { rows: [row] } = await sql<{ status: string | null; active_run_id: string | null }>`
    SELECT c.status,s.active_run_id FROM agent_sessions s LEFT JOIN agent_run_checkpoints c
      ON c.user_id=s.user_id AND c.session_id=s.id AND c.run_id=${run}
    WHERE s.id=${id} AND s.user_id=${key}
      AND (s.source IS NULL OR s.source='web') AND s.chat_type IS NULL
      ${backend === 'sqlite' ? sql`AND NOT EXISTS (SELECT 1 FROM desktop_im_sessions im
        WHERE im.owner_id=s.user_id AND im.session_id=s.id)` : sql``}`.execute(tx)
  if (!row) return { ...ref, status: 'unknown' }
  const current = row.active_run_id === run
  const terminal = row.status && ['completed', 'failed', 'cancelled'].includes(row.status)
  let status = current || terminal ? row.status : null
  status ??= await deliveryPhase(tx, backend, key, id, run) ?? 'unknown'
  if (status === 'waiting') {
    const tool = backend === 'sqlite' ? sql`json_extract(p.schema_json,'$.context.tool_name')` : sql`p.schema_json #>> '{context,tool_name}'`
    const current = backend === 'sqlite'
      ? sql`julianday(p.expires_at)>julianday('now')`
      : sql`p.expires_at>clock_timestamp()`
    const { rows: [prompt] } = await sql<{ tool: string }>`SELECT ${tool} AS tool FROM agent_interaction_bindings b
      JOIN interaction_prompts p ON p.id=b.prompt_id AND p.user_id=b.user_id AND p.session_id=b.session_id
      WHERE b.user_id=${key} AND b.session_id=${id} AND b.run_id=${run} AND p.status='active' AND ${current} LIMIT 1`.execute(tx)
    status = !prompt ? 'running' : prompt.tool === 'ask_user' ? 'waiting_input' : 'waiting_confirmation'
  }
  return { ...ref, status }
}

export async function flushPeerWaits(
  db: Db,
  owner: string | null,
  now: number,
  enqueue: (
    tx: Db,
    entry: { identity: RunIdentity; toolCallId: string; peer: Record<string, unknown> },
  ) => Promise<void>,
) {
  const { rows } = await sql<Row>`SELECT * FROM agent_peer_waits WHERE resolution IS NULL AND check_ms<=${now}
    ${owner === null ? sql`` : sql`AND owner_id=${owner}`} ORDER BY check_ms,deadline_ms,wait_id LIMIT 64`.execute(db)
  let delivered = 0
  for (const row of rows) {
    const sent = await db.transaction().execute(async (tx) => {
      // 条件更新与加密入箱在同一个事务，失败自动释放本次领取。
      const { rows: claimed } =
        await sql`UPDATE agent_peer_waits SET check_ms=${Math.min(now + 1000, Number(row.deadline_ms))}
        WHERE wait_id=${row.wait_id} AND resolution IS NULL AND check_ms<=${now} RETURNING wait_id`.execute(tx)
      if (!claimed.length) return false
      const sqlite = !(tx.getExecutor().adapter instanceof PostgresAdapter)
      const source = await sql`SELECT 1 FROM agent_sessions s
        WHERE s.id=${row.source_id} AND replace(CAST(s.user_id AS text),'-','')=${row.owner_id.replaceAll('-', '')}
          AND (s.source IS NULL OR s.source='web') AND s.chat_type IS NULL
          ${sqlite ? sql`AND NOT EXISTS (SELECT 1 FROM desktop_im_sessions im
            WHERE im.owner_id=s.user_id AND im.session_id=s.id)` : sql``}`.execute(tx)
      if (!source.rows.length) {
        await sql`UPDATE agent_peer_waits SET resolution='unavailable' WHERE wait_id=${row.wait_id}`.execute(tx)
        return false
      }
      const { targets, mode, onInteraction, cycle } = JSON.parse(row.refs) as PeerWait & { cycle?: boolean }
      const results = cycle ? [] : await Promise.all(targets.map((ref) => inspect(tx, row.owner_id, ref)))
      const pending = targets.filter((_, index) => !['completed','failed','cancelled'].includes(results[index]?.status ?? 'unknown'))
      const state = cycle ? 'cycle' : waitState(results, mode, onInteraction, now >= Number(row.deadline_ms))
      if (!state) return false
      await sql`UPDATE agent_peer_waits SET resolution=${state} WHERE wait_id=${row.wait_id}`.execute(tx)
      await enqueue(tx, {
        identity: { ownerId: row.owner_id, sessionId: String(row.source_id), runId: row.source_run },
        toolCallId: row.call_id,
        peer: { wait_id: row.wait_id, deadline: new Date(Number(row.deadline_ms)).toISOString(), state, timed_out: state === 'timed_out', results, pending },
      })
      return true
    })
    if (sent) delivered++
  }
  return delivered
}
