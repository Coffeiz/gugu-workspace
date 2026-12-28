import { collaborationText } from './input.js'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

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
export function waitSchema(children: boolean, wake = false) {
  return z
    .strictObject({
      targets: z
        .array(children ? z.union([sessionWatch, childWatch]) : sessionWatch)
        .min(1)
        .max(8),
      timeout: z.number().int().min(1).max(600).optional(),
      mode: z.enum(['any', 'all']).optional(),
      background: (wake ? z.boolean() : z.literal(false)).optional(),
      on_interaction: z.enum(['continue', 'return']).optional(),
    })
    .refine((v) => new Set(v.targets.map((w) => w.target)).size === v.targets.length,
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
  if (parsed.data.background === true && !canWake)
    return { code: 'unsupported', error: '当前会话不支持后台唤醒，请去掉 background 参数或设为 false。' }
  const { targets, mode = 'any', timeout = 60, on_interaction = 'return' } = parsed.data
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
  const readAbort = new AbortController()
  const readSignal = AbortSignal.any([signal, readAbort.signal])
  const until = Date.now() + timeout * 1000
  const wait_id = randomUUID()
  let timer: ReturnType<typeof setTimeout>
  let abort: () => void
  const deadline = new Promise<null>((resolve, reject) => {
    timer = setTimeout(() => resolve(null), timeout * 1000)
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  let results: (Watch & { status: string })[] = targets.map(w => ({ ...w, status: 'unknown' }))
  try {
    for (;;) {
      signal.throwIfAborted()
      const values = await Promise.race([deadline, Promise.all(
        targets.map(async (w: Watch) => {
          const item = await read(w, readSignal)
          if (!item) return null
          const mismatch =
            (w.run_id && w.run_id !== item.run_id) || (w.delivery_id && w.delivery_id !== item.delivery_id)
          return { ...w, can_wake: item.can_wake, status: mismatch || item.stale ? 'unknown' : item.status }
        }),
      )])
      signal.throwIfAborted()
      if (!values) {
        const pending = targets.filter((_, index) => !terminal.has(results[index]!.status))
        return { wait_id, deadline: new Date(until).toISOString(), timed_out: true, state: 'timed_out', results, pending }
      }
      if (values.includes(null)) return { error: '等待目标不可用', code: 'not_found' }
      results = values.filter((v) => v !== null).map(({ can_wake, ...result }) => result)
      const pending = targets.filter((_, index) => !terminal.has(results[index]!.status))
      const state = waitState(results, mode, on_interaction, Date.now() >= until)
      if (state)
        return {
          wait_id,
          deadline: new Date(until).toISOString(),
          timed_out: state === 'timed_out',
          state,
          results,
          pending,
        }
      const wake = canWake && values.every((item) => item?.can_wake)
      if (parsed.data.background === true && !wake) return { error: '目标不支持后台恢复', code: 'unsupported' }
      if (wake && parsed.data.background === true)
        return {
          wait_id,
          deadline: new Date(until).toISOString(),
          state: 'registered',
          pending,
          results,
          timed_out: false,
        }
      // 只核对带执行引用的轻量状态，不读取正文或发起推理。
      await sleep(Math.min(1000, until - Date.now()), undefined, { signal })
    }
  } finally {
    readAbort.abort()
    clearTimeout(timer!)
    signal.removeEventListener('abort', abort!)
    graph.delete(from)
  }
}
