import { filterConfiguredAgentTools } from '@gugu/agent/tools/configuration'
import { createHash } from 'node:crypto'
import { sql, type Kysely } from 'kysely'
import type { RunEvent } from '@gugu/agent/models'

const PUBLIC_TOOL_CATEGORIES = /^(read|write|edit|search|shell|execute|command|file|web|read_file|write_file|edit_file|run_command|agent_(list|read|create|wait|send|cancel|set|respond))$/

export function publicActivityToolName(name: string) {
  if (!name || name.startsWith('mcp_')) return 'tool'
  return filterConfiguredAgentTools([name]).includes(name) || PUBLIC_TOOL_CATEGORIES.test(name) ? name : 'tool'
}

export interface ToolSummaryItem {
  id: string
  name: string
  status: string
  elapsed_ms?: number
  error_code?: string
  error_excerpt?: string
}

export interface ToolSummary {
  total: number
  success: number
  failed: number
  cancelled: number
  active: number
  unknown: number
  elapsed_ms?: number
  wall_ms?: number
  started_at?: string
  ended_at?: string
  tools: { name: string; count: number }[]
  failures: ToolSummaryItem[]
  tools_truncated: boolean
}

export function parseToolError(raw: unknown): { error_code?: string; error_excerpt?: string } {
  if (raw == null) return {}
  let value: unknown = raw
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return {}
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try { value = JSON.parse(trimmed) } catch {
        return { error_excerpt: Array.from(trimmed).slice(0, 120).join('') }
      }
    } else {
      return { error_excerpt: Array.from(trimmed).slice(0, 120).join('') }
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const record = value as Record<string, unknown>
  const code = typeof record.code === 'string' && record.code.trim() ? record.code.trim() : undefined
  const textCandidate = typeof record.error === 'string' ? record.error
    : typeof record.message === 'string' ? record.message : ''
  const excerpt = textCandidate.trim() ? Array.from(textCandidate.trim()).slice(0, 120).join('') : undefined
  return {
    ...(code ? { error_code: code } : {}),
    ...(excerpt ? { error_excerpt: excerpt } : {}),
  }
}

export function buildToolSummary(items: readonly {
  id: string
  name: string
  status: string
  startedMs: number
  updatedMs: number
  elapsedMs?: number
  error_code?: string
  error_excerpt?: string
}[], isTerminal: boolean): ToolSummary | null {
  if (!items.length) return null
  let success = 0
  let failed = 0
  let cancelled = 0
  let active = 0
  let unknown = 0
  let elapsedSum = 0
  let hasDuration = false
  let minStart = Infinity
  let maxEnd = -Infinity
  let hasWall = false
  const counts = new Map<string, number>()
  const failures: ToolSummaryItem[] = []
  for (const item of items) {
    const name = publicActivityToolName(item.name)
    counts.set(name, (counts.get(name) ?? 0) + 1)
    const rawStatus = item.status
    const isLive = rawStatus === 'running' || rawStatus === 'waiting' || rawStatus === 'queued'
    const status = isLive && isTerminal ? 'unknown' : rawStatus
    const duration = typeof item.elapsedMs === 'number' && Number.isFinite(item.elapsedMs)
      ? Math.max(0, item.elapsedMs)
      : Number.isFinite(item.startedMs) && Number.isFinite(item.updatedMs) && item.updatedMs > item.startedMs
        ? item.updatedMs - item.startedMs
        : undefined
    if (duration !== undefined) {
      elapsedSum += duration
      hasDuration = true
    }
    if (Number.isFinite(item.startedMs) && item.startedMs > 0) {
      minStart = Math.min(minStart, item.startedMs)
      if (Number.isFinite(item.updatedMs) && item.updatedMs >= item.startedMs && (item.updatedMs > item.startedMs || duration !== undefined)) {
        maxEnd = Math.max(maxEnd, item.updatedMs, item.startedMs + (duration ?? 0))
        hasWall = true
      } else if (duration !== undefined) {
        maxEnd = Math.max(maxEnd, item.startedMs + duration)
        hasWall = true
      }
    }
    if (status === 'success' || status === 'completed') success++
    else if (status === 'error' || status === 'failed') {
      failed++
      failures.push({
        id: item.id,
        name,
        status: 'error',
        ...(duration !== undefined ? { elapsed_ms: duration } : {}),
        ...(item.error_code ? { error_code: item.error_code } : {}),
        ...(item.error_excerpt ? { error_excerpt: item.error_excerpt } : {}),
      })
    } else if (status === 'cancelled' || status === 'stopped') cancelled++
    else if (status === 'running' || status === 'waiting' || status === 'queued') active++
    else unknown++
  }
  const sortedTools = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const wallMs = hasWall && Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd >= minStart
    ? maxEnd - minStart
    : undefined
  return {
    total: items.length,
    success,
    failed,
    cancelled,
    active,
    unknown,
    ...(hasDuration ? { elapsed_ms: elapsedSum } : {}),
    ...(wallMs !== undefined ? { wall_ms: wallMs } : {}),
    ...(Number.isFinite(minStart) && minStart > 0 ? { started_at: new Date(minStart).toISOString() } : {}),
    ...(hasWall && Number.isFinite(maxEnd) && maxEnd > 0 ? { ended_at: new Date(maxEnd).toISOString() } : {}),
    tools: sortedTools.slice(0, 16).map(([name, count]) => ({ name, count })),
    failures,
    tools_truncated: sortedTools.length > 16,
  }
}

export function activityRecord(event: RunEvent) {
  if (event.type !== 'tool_call' && event.type !== 'tool_done') return
  const { name, toolCallId, status } = event.payload
  if (typeof toolCallId !== 'string' || typeof name !== 'string') return
  const id = createHash('sha256')
    .update(JSON.stringify([event.round, toolCallId]))
    .digest('hex')
    .slice(0, 24)
  const state =
    event.type === 'tool_call'
      ? status === 'queued'
        ? 'queued'
        : 'running'
      : ['success', 'error', 'cancelled', 'waiting'].includes(String(status))
        ? String(status)
        : 'unknown'
  return {
    id,
    name: publicActivityToolName(name),
    state,
  }
}

export function activityRevision(owner: string, session: number, run: string | null, version: string | number | undefined, status: string) {
  return createHash('sha256').update(JSON.stringify([owner, session, run, String(version), status])).digest('hex')
}

export async function readActivity(
  db: Kysely<any>,
  backend: 'postgres' | 'sqlite',
  owner: string,
  session: number,
  phase: string,
  requested?: string,
  includeTools = true,
) {
  const {
    rows: [run],
  } = await sql<{ run_id: string; status: string; version: string; phase: string; round: number | null; current: boolean | number }>`
    SELECT c.run_id,c.status,c.version,c.phase,r.round,c.run_id=s.active_run_id AS current FROM agent_run_checkpoints c
    JOIN agent_sessions s ON s.id=c.session_id AND s.user_id=c.user_id
    LEFT JOIN agent_run_rounds r ON r.session_id=c.session_id AND r.run_id=c.run_id
    WHERE c.user_id=${owner} AND c.session_id=${session}
      ${requested ? sql`AND c.run_id=${requested}` : sql``}
    ORDER BY CASE WHEN c.run_id=s.active_run_id THEN 0 ELSE 1 END,
      ${backend === 'postgres' ? sql`c.updated_at` : sql`c.updated_at_ms`} DESC,c.run_id DESC LIMIT 1`.execute(db)
  const delivery = requested && !run ? await deliveryPhase(db, backend, owner, session, requested) : null
  const execution = run?.run_id ?? (delivery ? requested! : null)
  const now = Date.now()
  const terminal = delivery === 'failed' || !!run && ['failed', 'cancelled', 'completed', 'unknown'].includes(run.status)
  let status = delivery ?? (terminal && run ? run.status : phase)
  if (requested && !delivery && !terminal && !run?.current) status = 'unknown'
  if (run?.status === 'running' && status === 'idle') status = 'running'
  if (run && !terminal && !status.startsWith('waiting') && status !== 'stopping') {
    const tool = backend === 'sqlite' ? sql`json_extract(p.schema_json,'$.context.tool_name')` : sql`p.schema_json #>> '{context,tool_name}'`
    const alive = backend === 'sqlite' ? sql`julianday(p.expires_at)>julianday('now')` : sql`p.expires_at>clock_timestamp()`
    const { rows: [prompt] } = await sql<{ id: number; kind: string; tool: string | null }>`
      SELECT p.id,p.kind,${tool} AS tool FROM agent_interaction_bindings b
      JOIN interaction_prompts p ON p.id=b.prompt_id AND p.user_id=b.user_id AND p.session_id=b.session_id
      WHERE b.user_id=${owner} AND b.session_id=${session} AND b.run_id=${run.run_id}
        AND p.status='active' AND ${alive} ORDER BY p.id DESC LIMIT 1`.execute(db)
    if (prompt)
      status = prompt.kind === 'choice' || prompt.kind === 'question' || prompt.kind === 'multi_choice'
        ? (prompt.tool === 'ask_user' ? 'waiting_input' : 'waiting_confirmation')
        : 'waiting_confirmation'
  }
  const { rows } = run && includeTools
    ? await sql<{ tool_id: string; name: string; state: string; started: number; updated: number }>`
    SELECT tool_id,name,state,started,updated FROM agent_activity WHERE session_id=${session} AND run_id=${run.run_id}
    ORDER BY CASE WHEN state IN ('running','waiting','queued') THEN 0 ELSE 1 END,
      CASE WHEN state IN ('running','waiting','queued') THEN started END,
      CASE WHEN state IN ('running','waiting','queued') THEN tool_id END,seq DESC,tool_id LIMIT 64`.execute(db)
    : { rows: [] }
  const tools = rows.map((r) => {
    const live = ['running', 'waiting', 'queued'].includes(r.state)
    return {
      id: r.tool_id,
      name: publicActivityToolName(r.name),
      label: publicActivityToolName(r.name),
      status: live && (terminal || status === 'unknown') ? 'unknown' : r.state,
      started_at: new Date(Number(r.started)).toISOString(),
      elapsed_ms: Math.max(0, (live && !terminal ? now : Number(r.updated)) - Number(r.started)),
    }
  })
  const active = tools.filter((t) => ['running', 'waiting', 'queued'].includes(t.status))
  return {
    status,
    round: run?.round ?? null,
    run_id: execution,
    delivery_id: execution,
    phase: terminal || status === 'idle' ? 'idle'
      : status === 'unknown' ? 'unknown'
        : status === 'stopping' ? 'stopping'
          : status.startsWith('waiting') ? 'waiting'
            : active.length || run?.phase === 'tools' ? 'tool'
              : run?.phase === 'prepare' ? 'preparing'
                : run?.phase === 'provider' ? 'generating' : 'unknown',
    pending_interaction: status.startsWith('waiting')
      ? { kind: status === 'waiting_confirmation' ? 'confirmation' : 'question', requires_owner: true }
      : null,
    revision: activityRevision(owner, session, execution, run?.version, status),
    observed_at: new Date(now).toISOString(),
    stale: status === 'unknown',
    coverage: 'partial',
    active_count: active.length,
    truncated: active.length > 16 || rows.length === 64,
    active_tools: active.slice(0, 16),
    recent_tools: tools.filter((t) => !active.includes(t)).slice(0, 5),
  }
}

// 仅检查该次投递，不把同一会话上另一轮的阶段套到尚无检查点的消息上。
export async function deliveryPhase(db: Kysely<any>, backend: 'sqlite' | 'postgres', owner: string, session: number, run: string) {
  const { rows: [receipt] } = await sql<{ dispatch: string }>`
    SELECT ${backend === 'sqlite' ? sql`CASE WHEN r.dispatch='started' AND EXISTS (
      SELECT 1 FROM agent_run_controls c WHERE c.user_id=s.user_id AND c.session_id=r.target_session_id
        AND c.run_id=r.target_run_id AND c.startup_failed=1
    ) THEN 'failed' ELSE r.dispatch END` : sql`r.dispatch`} AS dispatch
    FROM agent_inbox_deliveries r JOIN agent_sessions s ON s.id=r.target_session_id
    WHERE s.user_id=${owner} AND r.target_session_id=${session} AND r.target_run_id=${run}
      AND r.dispatch IN ('queued','started','cancelled') LIMIT 1`.execute(db)
  if (!receipt) return null
  if (receipt.dispatch === 'cancelled' || receipt.dispatch === 'failed') return receipt.dispatch
  if (backend === 'sqlite') return receipt.dispatch === 'queued' ? 'queued' : receipt.dispatch === 'started' ? 'running' : null
  const { rows: [dispatch] } = await sql<{ state: string }>`SELECT state FROM agent_run_dispatch
    WHERE user_id=${owner} AND session_id=${session} AND run_id=${run}
      AND NOT cancel_requested AND request_expires_at>clock_timestamp()`.execute(db)
  return dispatch?.state === 'queued' ? 'queued' : dispatch?.state === 'selected' ? 'running' : null
}
