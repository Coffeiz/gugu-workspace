import { sql, type Kysely } from 'kysely'
import { CoreError, dataContext } from '../contracts/index.js'

type Db = Kysely<any>
type Backend = 'sqlite' | 'postgres'
const labels = { interaction: '等待主人处理', completed: '已完成', failed: '执行失败', cancelled: '已取消', unknown: '结果待核对' }
export type TrackingEvent = keyof typeof labels
export type TrackingCommand = { delivery_id: string; action: 'status' | 'stop' }
export type TrackingResult = { tracking: boolean; event: TrackingEvent | null }
const ownerOf = (owner: string, backend: Backend) => backend === 'sqlite'
  ? dataContext(owner).ownerId.replaceAll('-', '') : dataContext(owner).ownerId

// events 存 JSON。null 表示只更新会话回执，空数组表示停止，非空数组才投递额外的 IM 摘要。
function notifications(events: string): TrackingEvent[] {
  return JSON.parse(events) ?? []
}

export async function subscribeSession(db: Db, source: number, target: number, delivery: string, notify?: string[]) {
  await sql`INSERT INTO agent_session_tracking(session_id,delivery_id,target,events)
    VALUES (${source},${delivery},${target},${JSON.stringify(notify ?? null)})
    ON CONFLICT(session_id,delivery_id) DO NOTHING`.execute(db)
  const { rows: [row] } = await sql<{events:string}>`SELECT events FROM agent_session_tracking
    WHERE session_id=${source} AND delivery_id=${delivery} AND target=${target}`.execute(db)
  if (!row) throw new CoreError('conflict','派发收据不匹配')
  return { delivery_id:delivery, notify:notifications(row.events), tracking:row.events !== '[]' }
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
    if (value.action === 'stop') {
      return db.transaction().execute(async tx => {
        const { rows:[row] } = await sql<Row>`UPDATE agent_session_tracking SET events='[]'
          WHERE ${scope} RETURNING events,last_event`.execute(tx)
        if (!row) throw new CoreError('not_found','跟踪记录不可用')
        await sql`DELETE FROM agent_session_notifications WHERE session_id=${source}
          AND delivery_id=${value.delivery_id} AND state='pending'`.execute(tx)
        return {tracking:false,event:row.last_event?.split(':')[0] as TrackingEvent ?? null}
      })
    }
    const { rows: [row] } = await sql<Row>`SELECT events,last_event FROM agent_session_tracking WHERE ${scope}`.execute(db)
    if (!row) throw new CoreError('not_found','跟踪记录不可用')
    return { tracking: row.events !== '[]', event: row.last_event?.split(':')[0] as TrackingEvent ?? null }
  }
}
type Row = { session_id:number; delivery_id:string; target:string | number; events:string; user_id:string; last_event:string|null; status:string|null; prompt_id:number|null }
type Hooks = {
  external?(target:number, delivery:string, source:number):Promise<string | undefined>
  notify?(source:number, text:string, owner:string, delivery:string):Promise<void | 'retry' | 'unknown'>
}
export async function collectSessionEvents(db: Db, _backend: Backend, hooks: Hooks = {}) {
  const { rows } = await sql<Row>`SELECT t.*,s.user_id,CASE WHEN t.target<=2147483647 AND NOT EXISTS(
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
        await db.transaction().execute(async tx => {
          const updated = await sql`UPDATE agent_session_tracking SET last_event=NULL WHERE session_id=${row.session_id}
            AND delivery_id=${row.delivery_id} AND last_event=${row.last_event} AND events<>'[]' RETURNING session_id`.execute(tx)
          if (updated.rows.length) await sql`DELETE FROM agent_session_notifications WHERE session_id=${row.session_id}
            AND delivery_id=${row.delivery_id} AND event=${row.last_event} AND state='pending'`.execute(tx)
        })
        continue
      }
      const event = state?.split(':')[0] as TrackingEvent
      if (!state || !Object.hasOwn(labels,event) || state === row.last_event) continue
      const notify = notifications(row.events).includes(event)
      await db.transaction().execute(async tx => {
        const { rows } = await sql`UPDATE agent_session_tracking SET last_event=${state},
          events=${event === 'interaction' ? row.events : '[]'}
          WHERE session_id=${row.session_id} AND delivery_id=${row.delivery_id} AND events=${row.events}
            AND last_event IS NOT DISTINCT FROM ${row.last_event} RETURNING session_id`.execute(tx)
        if (!rows.length) return
        await sql`DELETE FROM agent_session_notifications WHERE session_id=${row.session_id}
          AND delivery_id=${row.delivery_id} AND state='pending'`.execute(tx)
        if (!notify) return
        if (event === 'completed' && (await sql`SELECT 1 FROM agent_session_notifications
          WHERE session_id=${row.session_id} AND delivery_id=${row.delivery_id}
            AND event='im_reply' AND state='sent'`.execute(tx)).rows.length) return
        await sql`INSERT INTO agent_session_notifications(session_id,delivery_id,event,state,due)
          VALUES(${row.session_id},${row.delivery_id},${state},'pending',${Date.now()})
          ON CONFLICT DO NOTHING`.execute(tx)
      })
    } catch { failed = true }
  }
  if (hooks.notify) {
    // 跟踪状态与 IM 待投递事件原子提交，不写入定时任务通知。仅明确尚未发送时允许重试，传输结果不明时禁止盲目重发。
    const now = Date.now()
    await sql`UPDATE agent_session_notifications SET state='unknown'
      WHERE state='sending' AND due<${now}`.execute(db)
    const pending = await sql<Row & {event:string}>`SELECT n.*,s.user_id,t.target FROM agent_session_notifications n
      JOIN agent_sessions s ON s.id=n.session_id
      JOIN agent_session_tracking t ON t.session_id=n.session_id AND t.delivery_id=n.delivery_id
      WHERE n.state='pending' AND n.due<=${now} ORDER BY n.due LIMIT 100`.execute(db)
    for (const item of pending.rows) {
      const key = sql`session_id=${item.session_id} AND delivery_id=${item.delivery_id} AND event=${item.event}`
      const claim = await sql`UPDATE agent_session_notifications SET state='sending',due=${Date.now()+60000}
        WHERE ${key} AND state='pending' AND due<=${now} RETURNING session_id`.execute(db)
      if (!claim.rows.length) continue
      const label = labels[item.event.split(':')[0] as TrackingEvent]
      let result: void | 'retry' | 'unknown'
      try {
        result = await hooks.notify(item.session_id,`来源会话 #${item.session_id} → 目标会话 #${item.target}，${label}。`,item.user_id,item.delivery_id)
      } catch { failed = true; result = 'unknown' }
      if (result) {
        await sql`UPDATE agent_session_notifications SET state=${result==='retry'?'pending':'unknown'},due=${Date.now()+5000}
          WHERE ${key} AND state='sending'`.execute(db)
      } else await sql`DELETE FROM agent_session_notifications WHERE ${key} AND state='sending'`.execute(db)
    }
  }
  if (failed) throw new Error('会话订阅检查失败')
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
