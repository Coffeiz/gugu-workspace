import { sql, type Kysely } from 'kysely'
import { CoreError, dataContext } from '../contracts/index.js'

type Db = Kysely<any>
type Backend = 'sqlite' | 'postgres'
const states = ['interaction', 'completed', 'failed', 'cancelled', 'unknown'] as const
export type TrackingEvent = typeof states[number]
export type TrackingCommand = { delivery_id: string; action: 'status' | 'stop' }
export type TrackingResult = { tracking: boolean; event: TrackingEvent | null }
const ownerOf = (owner: string, backend: Backend) => backend === 'sqlite'
  ? dataContext(owner).ownerId.replaceAll('-', '') : dataContext(owner).ownerId

// 沿用跟踪表的活动标记。空数组表示停止，历史非空订阅仅继续更新回执。
export async function subscribeSession(db: Db, source: number, target: number, delivery: string) {
  await sql`INSERT INTO agent_session_tracking(session_id,delivery_id,target,events)
    VALUES (${source},${delivery},${target},'null')
    ON CONFLICT(session_id,delivery_id) DO NOTHING`.execute(db)
  const { rows: [row] } = await sql<{events:string}>`SELECT events FROM agent_session_tracking
    WHERE session_id=${source} AND delivery_id=${delivery} AND target=${target}`.execute(db)
  if (!row) throw new CoreError('conflict','派发收据不匹配')
  return { delivery_id:delivery, tracking:row.events !== '[]' }
}

export function createTrackingCommand(db: Db, backend: Backend) {
  return async (owner: string, source: number, command: unknown): Promise<TrackingResult> => {
    const value = command as TrackingCommand
    if (!Number.isSafeInteger(source) || source < 1 || !value || typeof value.delivery_id !== 'string' ||
        !value.delivery_id || value.delivery_id.length > 256 || !['status','stop'].includes(value.action))
      throw new CoreError('invalid_request','跟踪参数无效')
    const scope = sql`session_id=${source} AND delivery_id=${value.delivery_id}
      AND EXISTS(SELECT 1 FROM agent_sessions WHERE id=${source} AND user_id=${ownerOf(owner,backend)})`
    type Row = { events: string; last_event: string | null }
    const query = value.action === 'stop'
      ? sql<Row>`UPDATE agent_session_tracking SET events='[]' WHERE ${scope} RETURNING events,last_event`
      : sql<Row>`SELECT events,last_event FROM agent_session_tracking WHERE ${scope}`
    const { rows: [row] } = await query.execute(db)
    if (!row) throw new CoreError('not_found','跟踪记录不可用')
    return { tracking: row.events !== '[]', event: row.last_event?.split(':')[0] as TrackingEvent ?? null }
  }
}
type Row = { session_id:number; delivery_id:string; target:string | number; events:string; last_event:string|null; status:string|null; prompt_id:number|null }
type Hooks = {
  external?(target:number, delivery:string, source:number):Promise<string | undefined>

}
export async function collectSessionEvents(db: Db, _backend: Backend, hooks: Hooks = {}) {
  const { rows } = await sql<Row>`SELECT t.*,CASE WHEN t.target<=2147483647 AND NOT EXISTS(
      SELECT 1 FROM agent_sessions target WHERE target.id=t.target AND target.user_id=s.user_id
    ) THEN 'unknown' ELSE c.status END AS status,
      (SELECT max(b.prompt_id) FROM agent_interaction_bindings b JOIN interaction_prompts p ON p.id=b.prompt_id
        AND p.user_id=b.user_id AND p.session_id=b.session_id
        WHERE b.user_id=s.user_id AND b.session_id=t.target AND b.run_id=t.delivery_id AND p.status='active') AS prompt_id
    FROM agent_session_tracking t JOIN agent_sessions s ON t.session_id=s.id
    LEFT JOIN agent_run_checkpoints c ON c.user_id=s.user_id AND c.session_id=t.target AND c.run_id=t.delivery_id
    WHERE t.events<>'[]'`.execute(db)
  let failed = false
  for (const row of rows) {
    try {
      const target = Number(row.target)
      const state = target > 2147483647 ? await hooks.external?.(target,row.delivery_id,row.session_id)
        : row.status === 'waiting' && row.prompt_id ? 'interaction:' + row.prompt_id : row.status
      if (row.last_event?.startsWith('interaction:') && (state === 'running' || state === 'waiting')) {
        await sql`UPDATE agent_session_tracking SET last_event=NULL WHERE session_id=${row.session_id}
          AND delivery_id=${row.delivery_id} AND last_event=${row.last_event} AND events<>'[]'`.execute(db)
        continue
      }
      const event = state?.split(':')[0]
      if (!state || !states.some(value => value === event) || state === row.last_event) continue
      await sql`UPDATE agent_session_tracking SET last_event=${state},
        events=${event === 'interaction' ? row.events : '[]'}
        WHERE session_id=${row.session_id} AND delivery_id=${row.delivery_id} AND events=${row.events}
          AND last_event IS NOT DISTINCT FROM ${row.last_event}`.execute(db)
    } catch { failed = true }
  }
  if (failed) throw new Error('会话跟踪检查失败')
}

// 只广播本进程的提交信号，不在实例之间共享会话或账号内容。跨进程由定时核对补齐。
const listeners = { postgres: new Set<() => void>(), sqlite: new Set<() => void>() }
export function wakeSessionTracking(backend: Backend) {
  for (const scan of listeners[backend]) scan()
}

export function startSessionTracking(db: Db, backend: Backend, hooks: Hooks, diagnose: (error:unknown)=>void) {
  let pending: Promise<void> | undefined
  let dirty = false
  let closed = false
  function scan() {
    if (closed) return
    if (pending) { dirty = true; return }
    pending = collectSessionEvents(db,backend,hooks).catch(diagnose).finally(() => {
      pending = undefined
      if (dirty) { dirty = false; scan() }
    })
  }
  listeners[backend].add(scan)
  const timer = setInterval(scan, 1000)
  timer.unref()
  scan()
  return async () => {
    closed = true
    listeners[backend].delete(scan)
    clearInterval(timer)
    await pending
  }
}
