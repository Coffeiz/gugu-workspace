import { publicRunFailure } from '@gugu/model-gateway/run-failure'
import { collaborationText } from './input.js'
import { z } from 'zod'

const defaultTimeoutSeconds = 600
export const waitTimeout = z.number().int().min(1).max(defaultTimeoutSeconds).optional()
export const waitDeadline = (now: number, timeout = defaultTimeoutSeconds) => now + timeout * 1000
export const waitInput = z.strictObject({
  childId: z.string().regex(/^[0-9a-f]{8}$/u),
  runId: z.string().uuid().optional(),
  timeout: waitTimeout.describe('最多等待的秒数，默认 600'),
})
const ref = collaborationText(256)
const sessionWatch = z
  .strictObject({
    target: z
      .string()
      .regex(/^session:[1-9]\d{0,15}$/)
      .refine((v) => Number.isSafeInteger(Number(v.slice(8)))),
    delivery_id: ref.optional(),
    run_id: ref.optional(),
  })
  .refine((v) => !!v.delivery_id !== !!v.run_id, { params: { constraint: 'execution_reference' } })
const childWatch = z.strictObject({ target: z.string().regex(/^child:[0-9a-f]{8}$/) })
/** 默认且仅支持后台唤醒登记；已终态/需交互目标立即返回当前结果。 */
export function waitSchema(children: boolean) {
  return z
    .strictObject({
      targets: z
        .array(children ? z.union([sessionWatch, childWatch]) : sessionWatch)
        .min(1)
        .max(8),
      timeout: waitTimeout,
      mode: z.enum(['any', 'all']).optional(),
      on_interaction: z.enum(['continue', 'return']).optional(),
    })
    // 同一会话可有多条排队投递。按执行引用判重，循环检测仍按会话建边。
    .refine((v) => new Set(v.targets.map((w: Watch) =>
      JSON.stringify([w.target, w.run_id ?? w.delivery_id]),
    )).size === v.targets.length,
      { path: ['targets'], params: { constraint: 'unique_targets' } })
}
export type Watch = { target: string; run_id?: string; delivery_id?: string }
const graph = new Map<string, Set<string>>()
export const isWaitTerminal = (status: string) => ['completed', 'partial', 'failed', 'cancelled'].includes(status)
const interaction = new Set(['waiting_input', 'waiting_confirmation'])
export function waitState(
  results: readonly { status: string }[],
  mode: 'any' | 'all',
  onInteraction: 'return' | 'continue',
  expired: boolean,
) {
  const ended = results.filter(item => isWaitTerminal(item.status)).length
  if (ended === results.length || (mode === 'any' && ended > 0)) return 'ready'
  if (onInteraction === 'return' && results.some(item => interaction.has(item.status))) return 'interaction'
  if (results.some(item => item.status === 'unknown')) return 'unknown'
  return expired ? 'timed_out' : null
}

type WakeBlockedReason = 'wake_turn' | 'external' | 'missing_run_ref' | 'stale_snapshot' | 'subagent_source'

type Snapshot = {
  code?: string
  failure?: unknown
  can_wake?: boolean
  wake_blocked_reason?: WakeBlockedReason
  status: string
  run_id?: string | null
  delivery_id?: string | null
  stale?: boolean
}

export async function waitForAgents(
  input: unknown,
  scope: string,
  source: string,
  signal: AbortSignal,
  read: (watch: Watch, signal: AbortSignal) => Promise<Snapshot | null>,
  children = false,
  canWake = false,
) {
  const parsed = waitSchema(children).safeParse(input)
  if (!parsed.success) return { error: '等待参数无效', code: 'invalid_argument' }
  const { targets, mode = 'any', on_interaction = 'return' } = parsed.data
  const from = scope + '#' + source
  const edges = new Set(targets.filter((t) => t.target.startsWith('session:')).map((t) => scope + '#' + t.target))
  const seen = new Set<string>()
  function reaches(node: string): boolean {
    if (node === from) return true
    if (seen.has(node)) return false
    seen.add(node)
    return [...(graph.get(node) ?? [])].some(reaches)
  }
  if (graph.has(from) || [...edges].some(reaches)) return { error: '重复或循环等待', code: 'cycle' }
  graph.set(from, edges)
  const wait_id = globalThis.crypto.randomUUID()
  const deadlineMs = waitDeadline(Date.now(), parsed.data.timeout)
  try {
    signal.throwIfAborted()
    const values = await Promise.all(
      targets.map(async (w: Watch) => {
        const item = await read(w, signal)
        if (!item) return null
        const execution = w.target.startsWith('child:') ? item.run_id : undefined
        const mismatch =
          (w.run_id && w.run_id !== item.run_id) || (w.delivery_id && w.delivery_id !== item.delivery_id)
        const status = mismatch || item.stale ? 'unknown' : item.status
        const code = mismatch ? 'reference_mismatch'
          : item.code === 'delivery_not_found' || item.code === 'target_unavailable' ||
            item.code === 'stale_target' || item.code === 'reference_mismatch' ? item.code : 'outcome_unknown'
        const failure = status === 'failed' && publicRunFailure(item.failure)
        return { ...w, ...(execution && { run_id: execution }), can_wake: item.can_wake, ...(item.wake_blocked_reason && { wake_blocked_reason: item.wake_blocked_reason }), status, ...(failure && { failure }), ...(status === 'unknown' && { code }) }
      }),
    )
    signal.throwIfAborted()
    if (values.includes(null)) return { error: '等待目标不可用，请用 agent_list 核对目标和连接状态，勿重复等待不可见的会话', code: 'not_found' }
    const unavailable = values.find(item => item?.code === 'target_unavailable' || item?.code === 'delivery_not_found')
    if (unavailable) return {
      code: unavailable.code, target: unavailable.target,
      error: unavailable.code === 'delivery_not_found' ? '当前会话中找不到对应的执行记录，请核对会话和执行编号' : '目标会话不可见，请核对会话目录',
    }
    const results = values.filter((v) => v !== null).map(({ can_wake, wake_blocked_reason, ...result }) => result)
    const pending = targets.filter((_, index) => !isWaitTerminal(results[index]!.status))
    const state = waitState(results, mode, on_interaction, false)
    if (state)
      return {
        wait_id,
        deadline: new Date(deadlineMs).toISOString(),
        timed_out: false,
        ...(state === 'unknown' && { code: results.length === 1 ? values[0]?.code : 'outcome_unknown' }),
        state,
        results,
        pending,
      }
    if (!canWake)
      return { error: '当前会话不支持后台唤醒，请用 agent_read 查看进度。', code: 'unsupported' }
    if (!values.every(item => item && (isWaitTerminal(item.status) || item.can_wake))) {
      const blocked = values.find(item => item && !isWaitTerminal(item.status) && !item.can_wake)
      const reason = blocked?.wake_blocked_reason
      const message = reason === 'wake_turn'
        ? '当前运行本身是由后台唤醒触发的，为避免连锁递归，本轮不能再次登记后台等待（会话本身支持后台唤醒）。请用 agent_read 查看进度，或等待下一条用户消息后再登记。'
        : reason === 'stale_snapshot'
          ? '目标执行快照已过期，无法登记后台唤醒；请先用 agent_read 获取最新 run_id 后重试。'
          : reason === 'missing_run_ref'
            ? '登记后台唤醒需要提供具体的 run_id 或 delivery_id，请先用 agent_read 查询。'
            : reason === 'subagent_source'
              ? '子智能体会话不能登记跨会话后台等待，请用 agent_read 查看进度。'
              : '目标不支持后台唤醒，请用 agent_read 查看进度。'
      return { error: message, code: 'unsupported', ...(reason && { reason }) }
    }
    return {
      wait_id,
      deadline: new Date(deadlineMs).toISOString(),
      state: 'registered',
      pending,
      results,
      timed_out: false,
    }
  } finally {
    graph.delete(from)
  }
}
