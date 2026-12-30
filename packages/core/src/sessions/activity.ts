import { filterConfiguredAgentTools } from '@gugu/agent/tools/configuration'
import { createHash } from 'node:crypto'
import { sql, type Kysely } from 'kysely'
import type { RunEvent } from '@gugu/agent/models'

const PUBLIC_TOOL_CATEGORIES = /^(read|write|edit|search|shell|execute|command|file|web|read_file|write_file|edit_file|run_command|agent_(list|read|create|wait|send|cancel|set|respond))$/

export function publicActivityToolName(name: string) {
  if (!name || name.startsWith('mcp_')) return 'tool'
  return filterConfiguredAgentTools([name]).includes(name) || PUBLIC_TOOL_CATEGORIES.test(name) ? name : 'tool'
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
