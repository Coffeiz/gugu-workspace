import { historyCursor, historyMessage, invalidHistoryCursor, readHistoryCursor } from '@gugu/agent/sessions/history-page'
import {publicActivityToolName,readActivity} from './activity.js'
import { agentMessageSource } from '@gugu/agent/sessions/message-projection'
import { sql, type Kysely } from 'kysely'
import { dataContext } from '../contracts/index.js'
import type { RunIdentity } from '@gugu/agent/models'
import type {
  AgentSessionPhase, SessionDirectoryPort, SessionDirectoryEntry, SessionMessageEntry, SessionReadInput, SessionReadResult, SessionSendTarget,
} from '@gugu/agent/tools/sessions/directory'

interface SessionRow { chat_type: string | null; workspace_id?: number | string | null; model_id:string|null; reasoning_effort:string|null; id: number; title: string | null; source: string | null; summary: string | null; updated_at: string | null }
interface MessageRow { id: number; message_seq: number | string; role: string; content: string | null; content_json: unknown; created_at: string | null; sent_at: string | null; run_id?: string | null; round_id?: string | null; display_timeline?: unknown }

interface ToolSummaryItem {
  id: string
  name: string
  status: string
  elapsed_ms?: number
  error_code?: string
  error_excerpt?: string
}

interface ToolSummary {
  total: number
  success: number
  failed: number
  cancelled: number
  active: number
  unknown: number
  elapsed_ms?: number
  wall_ms?: number
  tools: { name: string; count: number }[]
  failures: ToolSummaryItem[]
  tools_truncated: boolean
}

function parseToolError(raw: unknown): { error_code?: string; error_excerpt?: string } {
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

function buildToolSummary(items: readonly {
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
    tools: sortedTools.slice(0, 16).map(([name, count]) => ({ name, count })),
    failures,
    tools_truncated: sortedTools.length > 16,
  }
}

function ownerKey(raw: string, backend: 'postgres' | 'sqlite'): string {
  const owner = dataContext(raw).ownerId
  return backend === 'sqlite' ? owner.replaceAll('-', '') : owner
}

function timestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  if (typeof value !== 'string') return ''
  return value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
}

function parseBlocks(raw: unknown): unknown[] | null {
  if (raw == null) return null
  let parsed: unknown = raw
  if (typeof parsed === 'string') { try { parsed = JSON.parse(parsed) } catch { return [] } }
  if (parsed === null || parsed === undefined) return []
  return Array.isArray(parsed) ? parsed : [parsed]
}

/** 用户与助手共用可见性规则。普通文本块无需咕咕消息来源，未知结构不参与投影。 */
export function projectSessionMessageContent(row: Pick<MessageRow, 'content' | 'content_json' | 'role'>): { text: string; fromSessionId: number | null; sentAt: string | null; forwardable: boolean } {
  const plain = typeof row.content === 'string' ? row.content : ''
  const blocks = parseBlocks(row.content_json)
  if (blocks === null) return { text: plain, fromSessionId: null, sentAt: null, forwardable: true }
  let fromSessionId: number | null = null
  let sentAt: string | null = null
  let allowed = blocks.length > 0
  const texts: string[] = []
  for (const block of blocks) {
    if (!block || typeof block !== 'object' || Array.isArray(block)) { allowed = false; continue }
    const value = block as Record<string, unknown>
    if (value.type === 'agent-message') {
      if (typeof value.from_session_id === 'number') fromSessionId = value.from_session_id
      if (typeof value.sent_at === 'string') sentAt = value.sent_at
      if (typeof value.text === 'string') texts.push(value.text)
    } else if (value.type === 'text' || value.type === 'transcript' || value.type === 'attachment_text') {
      if (typeof value.text === 'string') texts.push(value.text)
    } else allowed = false
  }
  return { text: plain || texts.join('\n'), fromSessionId, sentAt, forwardable: allowed }
}

// 普通派单必须命中账号下的主会话。群聊还必须保有该账号的 IM 绑定。
export const desktopSessionDeliveryTarget = sql`(s.source IS NULL OR s.source='web')
  AND (coalesce(s.chat_type,'c2c')='c2c' OR (s.chat_type='group' AND EXISTS (
    SELECT 1 FROM desktop_im_sessions im WHERE im.owner_id=s.user_id AND im.session_id=s.id)))`

/** 跨会话协作只使用当前绑定。工具投递是内部事件，不能伪造 IM 主人来信。 */
export async function boundPostgresSession(db: Kysely<any>, owner: string, id: number,
  origin?: { platform: string; botId: string; platformUserId: string; chatType: 'c2c' | 'group'; chatId: string | null }) {
  // 以 IM 身份发起协作时，另核对密封调度记录里的原始发言人和路由。
  const sender = origin ? sql`AND b.platform=${origin.platform} AND s.bot_id=${origin.botId}
    AND b.owner_platform_user_id=${origin.platformUserId} AND s.chat_type=${origin.chatType}
    ${origin.chatType === 'group' ? sql`AND s.chat_id=${origin.chatId}` : sql``}` : sql``
  const { rows } = await sql`SELECT 1 FROM agent_sessions s JOIN user_bots b
    ON b.user_id=s.user_id AND b.id::text=s.bot_id AND b.platform=s.source
    WHERE s.user_id=${owner} AND s.id=${id} ${sender} AND b.enabled AND b.owner_platform_user_id IS NOT NULL
      AND b.owner_platform_user_id<>'' AND (
        (s.chat_type='c2c' AND s.platform_user_id=b.owner_platform_user_id)
        OR (s.chat_type='group' AND s.chat_id IS NOT NULL AND s.chat_id<>'' AND
          CASE WHEN b.platform='feishu' THEN b.feishu_group_chat_enabled IS DISTINCT FROM FALSE
            ELSE b.group_chat_enabled IS TRUE END))`.execute(db)
  return rows.length === 1
}

export async function canRegisterPeerWait(db: Kysely<import('../data/schema.js').Database>, identity: Pick<RunIdentity, 'ownerId'> & Partial<RunIdentity>, backend: 'postgres' | 'sqlite') {
  if (!identity.sessionId || !identity.runId) return false
  const owner = ownerKey(identity.ownerId, backend)
  const {rows}=await sql`SELECT 1 FROM agent_sessions s WHERE s.user_id=${owner} AND s.id=${Number(identity.sessionId)}
          AND s.source IS DISTINCT FROM 'subagent'
          AND NOT EXISTS (SELECT 1 FROM agent_messages m WHERE m.session_id=s.id AND m.run_id=${identity.runId}
            AND m.role='system' AND CAST(m.content_json AS text) LIKE '%subagent_background_wake%')`.execute(db)
  return rows.length === 1
}

export function createSqlAgentSessionDirectoryReader(db: Kysely<any>, backend: 'postgres' | 'sqlite',
  executionPhases?: (ids: number[], ownerId: string, queued?: Map<number, number>) => Promise<Map<number, AgentSessionPhase>>,
): SessionDirectoryPort {
  return sessionQueries(db, backend, executionPhases)
}

// 外部入口在查询阶段排除 IM，避免被过滤的记录影响列表长度及分页。
export function sessionQueries(db: Kysely<any>, backend: 'postgres' | 'sqlite',
  executionPhases?: (ids: number[], ownerId: string, queued?: Map<number, number>) => Promise<Map<number, AgentSessionPhase>>,
  external = false,
) {
  async function directoryPhases(ids:number[], ownerId:string, queued?: Map<number, number>) {
    const phases = await executionPhases?.(ids,ownerId,queued)
    if (!phases) return
    const waiting = ids.filter(id => phases.get(id) === 'waiting_confirmation')
    if (!waiting.length) return phases
    const tool = backend === 'sqlite' ? sql`json_extract(p.schema_json,'$.context.tool_name')` : sql`p.schema_json #>> '{context,tool_name}'`
    const {rows} = await sql<{session_id:number}>`SELECT DISTINCT b.session_id FROM agent_interaction_bindings b
      JOIN interaction_prompts p ON p.id=b.prompt_id AND p.user_id=b.user_id AND p.session_id=b.session_id
      JOIN agent_sessions s ON s.id=b.session_id AND s.user_id=b.user_id AND s.active_run_id=b.run_id
      WHERE b.session_id IN (${sql.join(waiting)}) AND b.user_id=${ownerKey(ownerId,backend)}
        AND p.status='active' AND p.kind IN ('choice','question') AND ${tool}='ask_user'`.execute(db)
    for (const row of rows) phases.set(Number(row.session_id),'waiting_input')
    return phases
  }
  const visibility = external ? sql`AND (s.source IS NULL OR s.source='web') AND s.chat_type IS NULL
    AND NOT EXISTS (SELECT 1 FROM desktop_im_sessions im WHERE im.owner_id=s.user_id AND im.session_id=s.id)` : sql``
  const stamp = (column: string) => backend === 'postgres'
    ? sql`to_char(${sql.raw(column)} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') || 'Z'`
    : sql`${sql.raw(column)}`
  const workspace = backend === 'postgres' ? sql`s.workspace_id` : sql`json_extract(s.session_context,'$.workspace_binding.directory_id')`
  const imJoin = backend === 'sqlite'
    ? sql`LEFT JOIN desktop_im_sessions im ON im.owner_id=s.user_id AND im.session_id=s.id` : sql``
  const origin = backend === 'sqlite' ? sql`coalesce(im.platform,s.source,'web')` : sql`coalesce(s.source,'web')`
  const chatType = backend === 'sqlite'
    ? sql`CASE WHEN im.platform IS NOT NULL THEN coalesce(s.chat_type,'c2c') ELSE s.chat_type END` : sql`s.chat_type`
  const pageSize = 200

  async function sessionOf(owner: string, sessionId: number, deliverable = false): Promise<SessionRow | null> {
    const target = backend === 'sqlite' ? desktopSessionDeliveryTarget : sql`s.source IS DISTINCT FROM 'subagent'`
    const source = deliverable ? sql`AND ${target}` : sql``
    const result = await sql<SessionRow>`SELECT ${workspace} AS workspace_id,s.id, s.model_id,(SELECT reasoning_effort FROM agent_session_model_preferences p WHERE p.session_id=s.id AND p.model_id=s.model_id) AS reasoning_effort, s.title, ${origin} AS source, ${chatType} AS chat_type, s.summary, ${stamp('s.updated_at')} AS updated_at
      FROM agent_sessions s ${imJoin} WHERE s.user_id=${owner} AND s.id=${sessionId} AND s.source IS DISTINCT FROM 'subagent' ${visibility} ${source}`.execute(db)
    const row = result.rows[0]
    if (deliverable && backend === 'postgres' && row && row.source !== 'web' &&
      !await boundPostgresSession(db,owner,sessionId)) return null
    return row ? { ...row, id: Number(row.id) } : null
  }

  function toEntry(row: MessageRow): SessionMessageEntry {
    const { text, fromSessionId, sentAt } = projectSessionMessageContent(row)
    const source = fromSessionId === null ? undefined
      : parseBlocks(row.content_json)?.map(agentMessageSource).find(item => item?.from_session_id === fromSessionId)
    const role = row.role === 'assistant' ? 'assistant' as const : 'user' as const
    return {
      message_id: Number(row.id), seq: Number(row.message_seq), role,
      content: Array.from(text).slice(0, 1200).join(''), created_at: timestamp(row.created_at),
      ...(row.sent_at ? { sent_at: timestamp(row.sent_at) } : {}),
      ...(source && { received_from_agent: source.from_agent ?? 'gugu', received_from_session_title: source.from_session_title }),
      ...(fromSessionId !== null ? { received_from_session_id: fromSessionId, sent_at: sentAt ?? timestamp(row.sent_at) } : {}),
    }
  }

  async function timeline(owner: string, session: SessionRow, input: SessionReadInput, signal: AbortSignal) {
    const scope = 'session:' + session.id
    let before = readHistoryCursor(scope, input.cursor)
    if (input.cursor && !before) return invalidHistoryCursor
    const limit = Math.min(20, Math.max(1, input.limit ?? 5))
    const timelineSize = backend === 'postgres' ? sql`pg_column_size(m.display_timeline)` : sql`length(CAST(m.display_timeline AS TEXT))`
    const activeRunId = (await sql<{ active_run_id: string | null }>`SELECT active_run_id FROM agent_sessions WHERE id=${session.id} AND user_id=${owner}`.execute(db)).rows[0]?.active_run_id ?? null

    type RoundKeyRow = { round_key: string; run_id: string | null; first_seq: number | string; last_seq: number | string }
    const selected: Array<{ round_key: string; run_id: string | null; first_seq: number; last_seq: number; messages: MessageRow[] }> = []
    let beforeSeq = before?.time

    while (selected.length <= limit) {
      signal.throwIfAborted()
      const keyRows = (await sql<RoundKeyRow>`WITH msg_rounds AS (
        SELECT COALESCE('run:' || m.run_id, 'msg:' || CAST(m.id AS text)) AS round_key,
               m.run_id,
               MIN(m.message_seq) AS first_seq,
               MAX(m.message_seq) AS last_seq
        FROM agent_messages m
        JOIN agent_sessions s ON s.id=m.session_id AND s.user_id=${owner}
        WHERE m.session_id=${session.id} AND m.role IN ('user','assistant') AND m.canonical_batch_id IS NULL
        GROUP BY COALESCE('run:' || m.run_id, 'msg:' || CAST(m.id AS text)), m.run_id
      )
      SELECT round_key, run_id, first_seq, last_seq FROM msg_rounds
      ${beforeSeq !== undefined ? sql`WHERE last_seq < ${beforeSeq}` : sql``}
      ORDER BY last_seq DESC LIMIT ${limit + 1}`.execute(db)).rows
      if (!keyRows.length) break

      const keys = keyRows.map(r => r.round_key)
      const msgRows = (await sql<MessageRow & { round_key: string }>`SELECT
        COALESCE('run:' || m.run_id, 'msg:' || CAST(m.id AS text)) AS round_key,
        m.id, m.message_seq, m.role, m.run_id, m.round_id, m.content,
        CAST(m.content_json AS text) AS content_json,
        CASE WHEN ${timelineSize} > 1048576 THEN NULL ELSE m.display_timeline END AS display_timeline,
        ${stamp('m.created_at')} AS created_at, ${stamp('m.sent_at')} AS sent_at
        FROM agent_messages m
        WHERE m.session_id=${session.id} AND m.role IN ('user','assistant') AND m.canonical_batch_id IS NULL
          AND COALESCE('run:' || m.run_id, 'msg:' || CAST(m.id AS text)) IN (${sql.join(keys)})
        ORDER BY m.message_seq ASC`.execute(db)).rows
      const byKey = new Map<string, MessageRow[]>()
      for (const row of msgRows) {
        const list = byKey.get(row.round_key) ?? []
        list.push(row)
        byKey.set(row.round_key, list)
      }
      for (const round of keyRows) {
        const messages = (byKey.get(round.round_key) ?? []).filter(row => usable(row, 'all'))
        if (!messages.length) continue
        selected.push({
          round_key: round.round_key,
          run_id: round.run_id,
          first_seq: Number(round.first_seq),
          last_seq: Number(round.last_seq),
          messages,
        })
        if (selected.length > limit) break
      }
      const oldest = keyRows.at(-1)!
      beforeSeq = Number(oldest.last_seq)
      if (keyRows.length <= limit) break
    }

    const hasMore = selected.length > limit
    const page = selected.slice(0, limit).reverse()
    const runIds = [...new Set(page.map(r => r.run_id).filter((id): id is string => typeof id === 'string' && id.length > 0))]
    const activityByRun = new Map<string, { tool_id: string; name: string; state: string; started: number | string; updated: number | string }[]>()
    if (runIds.length) {
      const actRows = (await sql<{ run_id: string; tool_id: string; name: string; state: string; started: number | string; updated: number | string }>`
        SELECT run_id, tool_id, name, state, started, updated
        FROM agent_activity
        WHERE session_id=${session.id} AND run_id IN (${sql.join(runIds)})
        ORDER BY started ASC, seq ASC, tool_id ASC`.execute(db)).rows
      for (const act of actRows) {
        const list = activityByRun.get(act.run_id) ?? []
        list.push(act)
        activityByRun.set(act.run_id, list)
      }
    }

    const now = Date.now()
    const rounds = page.map(round => {
      const isTerminal = !round.run_id || round.run_id !== activeRunId
      let toolSummary: ToolSummary | null = null
      const timelineTools: {
        id: string; name: string; status: string; startedMs: number; updatedMs: number
        elapsedMs?: number; error_code?: string; error_excerpt?: string
      }[] = []
      const seenToolIds = new Set<string>()
      for (const msg of round.messages) {
        let rawTimeline = msg.display_timeline
        if (backend === 'sqlite' && typeof rawTimeline === 'string') {
          try { rawTimeline = JSON.parse(rawTimeline) } catch { rawTimeline = null }
        }
        if (!Array.isArray(rawTimeline)) continue
        for (const [idx, entry] of rawTimeline.entries()) {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
          const ev = entry as Record<string, unknown>
          if (ev.kind !== 'tool') continue
          const id = typeof ev.toolCallId === 'string' && ev.toolCallId ? ev.toolCallId
            : typeof ev.eventId === 'string' && ev.eventId ? ev.eventId : `${msg.id}:${idx}`
          if (seenToolIds.has(id)) continue
          seenToolIds.add(id)
          const status = typeof ev.toolStatus === 'string' ? ev.toolStatus : 'unknown'
          const startedMs = typeof ev.toolStartedAt === 'string' ? Date.parse(ev.toolStartedAt)
            : typeof ev.createdAt === 'string' ? Date.parse(ev.createdAt) : NaN
          const updatedMs = typeof ev.updatedAt === 'string' ? Date.parse(ev.updatedAt) : NaN
          const elapsedMs = typeof ev.toolDurationMs === 'number' && Number.isFinite(ev.toolDurationMs)
            ? Math.max(0, ev.toolDurationMs) : undefined
          const err = status === 'error' || status === 'failed' ? parseToolError(ev.toolResult) : {}
          timelineTools.push({
            id,
            name: typeof ev.toolName === 'string' && ev.toolName ? ev.toolName : 'tool',
            status,
            startedMs,
            updatedMs,
            elapsedMs,
            ...err,
          })
        }
      }
      if (timelineTools.length) {
        toolSummary = buildToolSummary(timelineTools, isTerminal)
      } else if (round.run_id) {
        const activities = activityByRun.get(round.run_id) ?? []
        if (activities.length) {
          toolSummary = buildToolSummary(activities.map(act => {
            const startedMs = Number(act.started)
            const live = ['running', 'waiting', 'queued'].includes(act.state)
            const updatedMs = live && !isTerminal ? now : Number(act.updated)
            return {
              id: act.tool_id,
              name: act.name,
              status: act.state,
              startedMs,
              updatedMs,
            }
          }), isTerminal)
        }
      }
      const roundId = [...round.messages].reverse().find(m => typeof m.round_id === 'string' && m.round_id)?.round_id ?? null
      return {
        run_id: round.run_id ?? null,
        round_id: roundId,
        anchor_seq: round.first_seq,
        messages: round.messages.map(row => historyMessage(
          row.role,
          projectSessionMessageContent(row).text,
          { ...toEntry(row), message_id: String(row.id) },
          4000,
        )),
        ...(toolSummary ? { tool_summary: toolSummary } : {}),
      }
    })
    return {
      rounds,
      next_cursor: hasMore && page.length ? historyCursor(scope, { time: page[0]!.first_seq, key: page[0]!.round_key }) : null,
      has_more: hasMore,
    }
  }

  async function fetchWindow(sessionId: number, options: { before?: number; after?: number; limit: number; role?: 'all' | 'user' | 'assistant' }): Promise<MessageRow[]> {
    const role = options.role && options.role !== 'all' ? sql`AND m.role=${options.role}` : sql``
    const direction = options.after !== undefined ? sql`ASC` : sql`DESC`
    const cursor = options.after !== undefined ? sql`AND m.message_seq > ${options.after}`
      : options.before !== undefined ? sql`AND m.message_seq < ${options.before}` : sql``
    const result = await sql<MessageRow>`SELECT m.id, m.message_seq, m.role, m.content, CAST(m.content_json AS TEXT) AS content_json, ${stamp('m.created_at')} AS created_at, ${stamp('m.sent_at')} AS sent_at
      FROM agent_messages m WHERE m.session_id=${sessionId} AND m.role IN ('user','assistant') AND m.canonical_batch_id IS NULL ${role} ${cursor}
      ORDER BY m.message_seq ${direction} LIMIT ${options.limit}`.execute(db)
    return options.after !== undefined ? [...result.rows] : [...result.rows.reverse()]
  }

  function usable(row: MessageRow, role: 'all' | 'user' | 'assistant'): boolean {
    if (role !== 'all' && row.role !== role) return false
    const projected = projectSessionMessageContent(row)
    if (!projected.forwardable) return false
    return projected.text.trim().length > 0
  }

  async function collectDescending(sessionId: number, role: 'all' | 'user' | 'assistant', limit: number, options: { before?: number; accept?: (row: MessageRow) => boolean; signal: AbortSignal }): Promise<MessageRow[]> {
    const out: MessageRow[] = []
    let before = options.before
    while (out.length < limit) {
      options.signal.throwIfAborted()
      const chunk = await fetchWindow(sessionId, { before, limit: pageSize, role })
      if (!chunk.length) break
      for (let index = chunk.length - 1; index >= 0 && out.length < limit; index--) {
        const row = chunk[index]!
        if (usable(row, role) && (!options.accept || options.accept(row))) out.push(row)
      }
      const oldest = Number(chunk[0]!.message_seq)
      if (before !== undefined && oldest >= before) break
      before = oldest
      if (chunk.length < pageSize) break
    }
    return out.reverse()
  }

  async function collectAscending(sessionId: number, role: 'all' | 'user' | 'assistant', limit: number, after: number, signal: AbortSignal): Promise<{ rows: MessageRow[]; hasMore: boolean }> {
    const out: MessageRow[] = []
    let cursor = after
    while (out.length <= limit) {
      signal.throwIfAborted()
      const chunk = await fetchWindow(sessionId, { after: cursor, limit: pageSize, role })
      if (!chunk.length) return { rows: out.slice(0, limit), hasMore: false }
      for (const row of chunk) {
        if (!usable(row, role)) continue
        if (out.length === limit) return { rows: out, hasMore: true }
        out.push(row)
      }
      cursor = Number(chunk[chunk.length - 1]!.message_seq)
      if (chunk.length < pageSize) return { rows: out, hasMore: false }
    }
    return { rows: out.slice(0, limit), hasMore: true }
  }

  const sessionEntry = (row: SessionRow, phase: AgentSessionPhase = 'idle', queued?: Map<number, number>): SessionDirectoryEntry => ({
    ...(queued?.has(Number(row.id)) && { queued_count: queued.get(Number(row.id)) }),
    platform: 'gugu',
    workspace_id: row.workspace_id ?? 'personal',
    ...(row.model_id != null ? { model_id: row.model_id } : {}),
    ...(row.reasoning_effort != null ? { reasoning_effort: row.reasoning_effort } : {}),
    session_id: Number(row.id), title: row.title || '未命名对话', source: row.source, chat_type: row.chat_type,
    summary: row.summary || '', updated_at: timestamp(row.updated_at),
    execution_phase: phase,
    ...(phase === 'waiting_input' || phase === 'waiting_confirmation' ? {
      interaction: { kind: phase === 'waiting_input' ? 'question' : 'confirmation', title:phase === 'waiting_input' ? '等待回答' : '等待确认', requires_owner: true },
    } : {}),
  })

  return {
    async lookup(ownerId: string, id: number, signal: AbortSignal) {
      signal.throwIfAborted()
      const session = await sessionOf(ownerKey(ownerId, backend), id)
      if (!session) return null
      const queued = new Map<number, number>()
      const phase = (await directoryPhases([id], ownerId, queued))?.get(id)
      signal.throwIfAborted()
      return sessionEntry(session, phase, queued)
    },
    async list(identity: Pick<RunIdentity,'ownerId'>, input: Parameters<SessionDirectoryPort['list']>[1], signal: AbortSignal) {
      signal.throwIfAborted()
      const owner = ownerKey(identity.ownerId, backend)
      const source = input.source ? sql`AND ${origin}=${input.source}` : sql``
      const status = input.status
      // 运行结果和当前是否空闲是两个维度。只在显式筛选失败时查询最近的检查点。
      const failed = status === 'failed' ? sql`AND s.active_run_id IS NULL AND (
        SELECT c.status FROM agent_run_checkpoints c WHERE c.user_id=s.user_id AND c.session_id=s.id
        ORDER BY ${backend === 'postgres' ? sql`c.updated_at` : sql`c.updated_at_ms`} DESC,c.run_id DESC LIMIT 1
      )='failed'` : sql``
      const scanSize = input.query || (status && status !== 'all') ? pageSize : input.limit
      const entries: SessionDirectoryEntry[] = []
      for (let offset = 0; entries.length < input.limit; offset += scanSize) {
        signal.throwIfAborted()
        const { rows } = await sql<SessionRow>`SELECT ${workspace} AS workspace_id,s.id, s.model_id,(SELECT reasoning_effort FROM agent_session_model_preferences p WHERE p.session_id=s.id AND p.model_id=s.model_id) AS reasoning_effort, s.title, ${origin} AS source, ${chatType} AS chat_type, s.summary, ${stamp('s.updated_at')} AS updated_at
          FROM agent_sessions s ${imJoin} WHERE s.user_id=${owner} AND s.source IS DISTINCT FROM 'subagent' ${visibility} ${source} ${failed}
          ORDER BY s.updated_at DESC, s.id DESC LIMIT ${scanSize} OFFSET ${offset}`.execute(db)
        const queued = new Map<number, number>()
        const phases = rows.length ? await directoryPhases(rows.map(row => Number(row.id)), identity.ownerId, queued) : undefined
        signal.throwIfAborted()
        for (const row of rows) {
          if(input.query && !(row.title||'未命名对话').toLowerCase().includes(input.query.toLowerCase())) continue
          const entry = sessionEntry(row, phases?.get(Number(row.id)), queued)
          if (status === 'failed') entry.status = 'failed'
          if (!status || status === 'all' || entry.status === status || entry.execution_phase === status || (status === 'queued' && entry.queued_count)) entries.push(entry)
          if (entries.length === input.limit) break
        }
        if (rows.length < scanSize) break
      }
      return entries
    },
    async read(identity: Pick<RunIdentity,'ownerId'> & Partial<RunIdentity>, input: SessionReadInput, signal: AbortSignal): Promise<SessionReadResult | { error:string; code:string } | null> {
      signal.throwIfAborted()
      const owner = ownerKey(identity.ownerId, backend)
      const session = await sessionOf(owner, input.session_id)
      if (!session) return null
      const phase = (await directoryPhases([session.id], identity.ownerId))?.get(session.id)
      const snapshot=input.view&&input.view!=='history'||input.include_tools
        ? await readActivity(db,backend,owner,input.session_id,phase??'idle',input.run_id??input.delivery_id,input.view!=='timeline'):undefined
      if (input.view === 'timeline') {
        const page = await timeline(owner, session, input, signal)
        if ('error' in page) return page
        return { ...sessionEntry({ ...session, summary: null }, phase), ...page, snapshot, messages: [], has_more: !!page.next_cursor }
      }
      let can_wake=false
      if(snapshot && !external && identity.sessionId && identity.runId &&
         (input.run_id||input.delivery_id) && snapshot.run_id && !snapshot.stale){
        can_wake = await canRegisterPeerWait(db, identity, backend)
      }
      const extra=snapshot?{snapshot:{...snapshot,can_wake},...(input.include_tools?{tools:[...snapshot.active_tools,...snapshot.recent_tools]}:{})}:{}
      if(input.view==='status'||input.run_id||input.delivery_id)return {...sessionEntry({...session,summary:null},phase),...extra,messages:[],has_more:false}
      const limit = input.limit
      const role = input.role ?? 'all'
      let rows: MessageRow[] = []
      let hasMore = false
      if (input.around_message_id !== undefined) {
        const anchor = (await sql<{ seq: number | string }>`SELECT m.message_seq AS seq FROM agent_messages m
          WHERE m.session_id=${input.session_id} AND m.id=${input.around_message_id} AND m.role IN ('user','assistant')
            AND m.canonical_batch_id IS NULL`.execute(db)).rows[0]
        if (!anchor) return { ...sessionEntry(session, phase), ...extra, ...(input.include_tools && { tools: [] }), messages: [], has_more: false }
        const seq = Number(anchor.seq)
        const candidate = (await fetchWindow(input.session_id, { after: seq - 1, limit: 1 }))[0]
        const middle = candidate && Number(candidate.message_seq) === seq && usable(candidate, role) ? [candidate] : []
        const remaining = limit - middle.length
        const older = await collectDescending(input.session_id, role, remaining + 1, { before: seq, signal })
        const newer = await collectAscending(input.session_id, role, remaining + 1, seq, signal)
        const initialOlder = Math.min(older.length, Math.floor(remaining / 2))
        const takeNewer = Math.min(newer.rows.length, remaining - initialOlder)
        const takeOlder = Math.min(older.length, remaining - takeNewer)
        rows = [...older.slice(older.length - takeOlder), ...middle, ...newer.rows.slice(0, takeNewer)]
        hasMore = older.length > takeOlder || newer.rows.length > takeNewer || newer.hasMore
      } else if (input.after_seq !== undefined) {
        const page = await collectAscending(input.session_id, role, limit, input.after_seq, signal)
        rows = page.rows
        hasMore = page.hasMore
      } else {
        const needle = input.query?.toLowerCase()
        rows = await collectDescending(input.session_id, role, limit + 1, {
          before: input.before_seq, signal,
          accept: needle === undefined ? undefined : row => projectSessionMessageContent(row).text.toLowerCase().includes(needle),
        })
        hasMore = rows.length > limit
        if (hasMore) rows.shift()
      }
      signal.throwIfAborted()
      const tools = !input.include_tools || !rows.length ? [] : (await sql<{
        tool_id: string; run_id: string; name: string; state: string; started: number; updated: number; anchor_seq: number;
      }>`WITH anchors AS (
        SELECT m.run_id,min(m.message_seq) AS anchor_seq FROM agent_messages m
        JOIN agent_sessions s ON s.id=m.session_id AND s.user_id=${owner}
        WHERE m.session_id=${session.id} AND m.id IN (${sql.join(rows.map(row => row.id))}) AND m.run_id IS NOT NULL
        GROUP BY m.run_id
      )
      SELECT t.tool_id,t.run_id,t.name,t.state,t.started,t.updated,a.anchor_seq
      FROM anchors a JOIN agent_activity t ON t.session_id=${session.id} AND t.run_id=a.run_id
      ORDER BY a.anchor_seq,t.started,t.tool_id LIMIT 64`.execute(db)).rows.map(tool => {
        const name = publicActivityToolName(tool.name)
        return {
          id: tool.tool_id, run_id: tool.run_id, name, label: name, status: tool.state,
          started_at: new Date(Number(tool.started)).toISOString(),
          elapsed_ms: Math.max(0, Number(tool.updated) - Number(tool.started)),
          anchor_seq: Number(tool.anchor_seq),
        }
      })
      signal.throwIfAborted()
      return { ...sessionEntry(session, phase), ...extra, ...(input.include_tools && { tools }),
        messages: rows.map(toEntry), has_more: hasMore }
    },
    async rejectionReason(identity: RunIdentity, sessionId: number) {
      const session = await sessionOf(ownerKey(identity.ownerId, backend), sessionId)
      if (!session) return null
      if (!await sessionOf(ownerKey(identity.ownerId, backend), sessionId, true)) return '目标会话不可投递，请核对账号、机器人绑定与群聊开关'
      return null
    },
    async target(identity: RunIdentity, sessionId: number, signal: AbortSignal): Promise<SessionSendTarget | null> {
      signal.throwIfAborted()
      const owner = ownerKey(identity.ownerId, backend)
      const session = await sessionOf(owner, sessionId, true)
      signal.throwIfAborted()
      return session ? { session_id: Number(session.id), title: session.title || '未命名对话', source: session.source } : null
    },
  }
}
