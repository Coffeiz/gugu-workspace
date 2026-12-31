import { publicRunFailure } from '@gugu/model-gateway/run-failure'
import { collaborationText } from './input.js'
import { z } from 'zod'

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
export function waitSchema(children: boolean, _wake = false) {
  return z
    .strictObject({
      targets: z
        .array(children ? z.union([sessionWatch, childWatch]) : sessionWatch)
        .min(1)
        .max(8),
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
const terminal = new Set(['completed', 'failed', 'cancelled'])
const interaction = new Set(['waiting_input', 'waiting_confirmation'])
export function waitState(
  results: readonly { status: string }[],
  mode: 'any' | 'all',
  onInteraction: 'return' | 'continue',
  expired: boolean,
) {
  const ended = results.filter(item => terminal.has(item.status)).length
  if (ended === results.length || (mode === 'any' && ended > 0)) return 'ready'
  if (onInteraction === 'return' && results.some(item => interaction.has(item.status))) return 'interaction'
  if (results.some(item => item.status === 'unknown')) return 'unknown'
  return expired ? 'timed_out' : null
}

type Snapshot = {
  code?: string
  failure?: unknown
  can_wake?: boolean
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
  const parsed = waitSchema(children, true).safeParse(input)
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
  const pinned = new Map<string, string>()
  const wait_id = globalThis.crypto.randomUUID()
  const deadlineMs = Date.now() + 600_000
  try {
    signal.throwIfAborted()
    const values = await Promise.all(
      targets.map(async (w: Watch) => {
        const item = await read(w, signal)
        if (!item) return null
        if (w.target.startsWith('child:') && item.run_id && !pinned.has(w.target)) pinned.set(w.target, item.run_id)
        const execution = pinned.get(w.target)
        const mismatch = (execution && execution !== item.run_id) ||
          (w.run_id && w.run_id !== item.run_id) || (w.delivery_id && w.delivery_id !== item.delivery_id)
        const status = mismatch || item.stale ? 'unknown' : item.status
        const code = mismatch ? 'reference_mismatch'
          : item.code === 'delivery_not_found' || item.code === 'target_unavailable' ||
            item.code === 'stale_target' || item.code === 'reference_mismatch' ? item.code : 'outcome_unknown'
        const failure = status === 'failed' && publicRunFailure(item.failure)
        return { ...w, ...(execution && { run_id: execution }), can_wake: item.can_wake, status, ...(failure && { failure }), ...(status === 'unknown' && { code }) }
      }),
    )
    signal.throwIfAborted()
    if (values.includes(null)) return { error: '等待目标不可用，请用 agent_list 核对目标和连接状态，勿重复等待不可见的会话', code: 'not_found' }
    const unavailable = values.find(item => item?.code === 'target_unavailable' || item?.code === 'delivery_not_found')
    if (unavailable) return {
      code: unavailable.code, target: unavailable.target,
      error: unavailable.code === 'delivery_not_found' ? '当前会话中找不到对应的执行记录，请核对会话和执行编号' : '目标会话不可见，请核对会话目录',
    }
    const results = values.filter((v) => v !== null).map(({ can_wake, ...result }) => result)
    const pending = targets.filter((_, index) => !terminal.has(results[index]!.status))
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
    if (!values.every((item) => item?.can_wake))
      return { error: '目标不支持后台唤醒，请用 agent_read 查看进度。', code: 'unsupported' }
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
