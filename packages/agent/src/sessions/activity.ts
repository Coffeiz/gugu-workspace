import { filterConfiguredAgentTools } from '../tools/configuration.js'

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
