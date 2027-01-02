import { publicRunFailure, type RunFailure } from '@gugu/model-gateway/run-failure'
import { isWaitTerminal, waitState } from '@gugu/agent/tools/agents/wait'
import { boundPostgresSession } from './session-binding.js'
import { deliveryPhase } from './activity.js'
import { PostgresAdapter, sql, type Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
import type { RunIdentity, PeerWait } from '@gugu/agent/models'
import type { ExternalWaitReader, ExternalWaitRef, PeerWaitEnqueue } from '@gugu/agent/subagent/state/peer-wait'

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
type Ref = ExternalWaitRef

export async function registerPeerWait(tx: Db, identity: RunIdentity, wait: PeerWait) {
  const { toolCallId, waitId, deadlineMs, targets, mode, onInteraction, bindings } = wait
  // 先取得写锁再读图。SQLite 的首条写操作串行化登记，PG 按所有者串行化。
  const owner = identity.ownerId.replaceAll('-', '')
  if (tx.getExecutor()?.adapter instanceof PostgresAdapter || tx.getExecutor()?.adapter?.supportsTransactionalDdl)
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${'peer-wait:' + owner},0))`.execute(tx)
  const { rows: inserted } = await sql`INSERT INTO agent_peer_waits(owner_id,source_id,source_run,call_id,wait_id,refs,deadline_ms,check_ms)
    VALUES(${identity.ownerId},${Number(identity.sessionId)},${identity.runId},${toolCallId},${waitId},
      ${JSON.stringify({ targets, mode, onInteraction, bindings })},${deadlineMs},0)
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
async function inspect(tx: Db, source: Row, ref: Ref) {
  const owner = source.owner_id
  if (ref.target.startsWith('child:')) {
    if (!ref.run_id) return { ...ref, status: 'unknown' }
    // 短号在父会话内稳定，续聊会切换 current_run_id。只读取登记时绑定的执行。
    const { rows: [delivery] } = await sql<{ status: string }>`
      SELECT d.status FROM agent_subagent_deliveries d
      JOIN agent_subagent_executions e ON e.child_run_id=d.child_run_id
      JOIN agent_subagent_bindings b ON b.child_session_id=e.child_session_id
        AND b.owner_id=d.owner_id AND b.parent_session_id=d.parent_session_id
      WHERE d.owner_id=${owner} AND d.parent_session_id=${String(source.source_id)}
        AND b.child_id=${ref.target.slice(6)} AND d.child_run_id=${ref.run_id}`.execute(tx)
    return { ...ref, status: delivery?.status ?? 'unknown' }
  }
  const id = Number(ref.target.slice(8))
  const backend = tx.getExecutor()?.adapter instanceof PostgresAdapter || tx.getExecutor()?.adapter?.supportsTransactionalDdl ? 'postgres' : 'sqlite'
  const key = backend === 'postgres' ? owner : owner.replaceAll('-', '')
  const run = ref.run_id ?? ref.delivery_id
  if (!run) return { ...ref, status: 'unknown' }
  const { rows: [row] } = await sql<{ status: string | null; active_run_id: string | null; source: string | null }>`
    SELECT c.status,s.active_run_id,${backend === 'postgres' ? sql`s.source` : sql`NULL`} AS source FROM agent_sessions s LEFT JOIN agent_run_checkpoints c
      ON c.user_id=s.user_id AND c.session_id=s.id AND c.run_id=${run}
    WHERE s.id=${id} AND s.user_id=${key}`.execute(tx)
  if (!row || (row.source && row.source !== 'web' && !await boundPostgresSession(tx,key,id))) return { ...ref, status: 'unknown' }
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

// 状态事件只提前核对，不代替账本。登记前到达的事件由首次扫描覆盖。
export async function expediteExternalWaits(db: Db, ownerId: string, target: number) {
  const changed = await sql`UPDATE agent_peer_waits SET check_ms=0
    WHERE owner_id=${ownerId} AND resolution IS NULL AND check_ms>0
    AND EXISTS (SELECT 1 FROM json_each(refs,'$.targets') t
      WHERE json_extract(t.value,'$.target')=${'session:' + target}) RETURNING wait_id`.execute(db)
  return changed.rows.length > 0
}

// 外部执行账本由宿主按当前账号读取。不能在 Core 写事务内跨进程查询，队列查询会回到同一数据库。
export type { ExternalWaitReader } from '@gugu/agent/subagent/state/peer-wait'

export async function flushPeerWaits(
  db: Db,
  owner: string | null,
  now: number,
  enqueue: PeerWaitEnqueue<Db>,
  readExternal?: ExternalWaitReader,
) {
  const { rows } = await sql<Row>`SELECT * FROM agent_peer_waits WHERE resolution IS NULL AND check_ms<=${now}
    ${owner === null ? sql`` : sql`AND owner_id=${owner}`} ORDER BY check_ms,deadline_ms,wait_id LIMIT 64`.execute(db)
  let delivered = 0
  for (const row of rows) {
    const { targets, mode, onInteraction, cycle, bindings } = JSON.parse(row.refs) as PeerWait & { cycle?: boolean }
    const external = new Map<Ref, string>()
    const failures = new Map<Ref, RunFailure>()
    if (!cycle && owner !== null && !(db.getExecutor()?.adapter instanceof PostgresAdapter || db.getExecutor()?.adapter?.supportsTransactionalDdl)) {
      await Promise.all(targets.map(async ref => {
        if (!ref.target.startsWith('session:') || Number(ref.target.slice(8)) <= 2147483647) return
        // 临时断线留待下次核对，删除或撤权时停止续跑。
        const binding = bindings?.[ref.target]
        const status = binding && readExternal
          ? await readExternal(ref, row.source_id, binding).catch(() => null)
          : 'revoked'
        if (status && typeof status === 'object') {
          const failure = publicRunFailure(status.failure)
          if (failure) failures.set(ref, failure)
          external.set(ref, 'failed')
        } else external.set(ref, status ?? (now >= Number(row.deadline_ms) ? 'unknown' : 'unavailable'))
      }))
    }
    const sent = await db.transaction().execute(async (tx) => {
      // 条件更新与加密入箱在同一个事务，失败自动释放本次领取。
      const { rows: claimed } =
        await sql`UPDATE agent_peer_waits SET check_ms=${Math.min(now + 1000, Number(row.deadline_ms))}
        WHERE wait_id=${row.wait_id} AND resolution IS NULL AND check_ms<=${now} RETURNING wait_id`.execute(tx)
      if (!claimed.length) return false
      const sqlite = !(tx.getExecutor()?.adapter instanceof PostgresAdapter || tx.getExecutor()?.adapter?.supportsTransactionalDdl)
      const source = await sql<{source:string | null}>`SELECT ${sqlite ? sql`NULL` : sql`s.source`} AS source FROM agent_sessions s
        WHERE s.id=${row.source_id} AND replace(CAST(s.user_id AS text),'-','')=${row.owner_id.replaceAll('-', '')}
          `.execute(tx)
      const session = source.rows[0]
      if (!session || [...external.values()].includes('revoked') || (session.source && session.source !== 'web' && !await boundPostgresSession(tx,row.owner_id,row.source_id))) {
        await sql`UPDATE agent_peer_waits SET resolution='unavailable' WHERE wait_id=${row.wait_id}`.execute(tx)
        return false
      }
      const results = cycle ? [] : await Promise.all(targets.map(ref => external.has(ref)
        ? { ...ref, status: external.get(ref)!, ...(failures.has(ref) && {failure: failures.get(ref)}) } : inspect(tx, row, ref)))
      const pending = targets.filter((_, index) => !isWaitTerminal(results[index]?.status ?? 'unknown'))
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
