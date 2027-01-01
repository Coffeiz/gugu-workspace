import { mergeSessionDirectory } from '@gugu/agent/tools/meta/external'
import type { SessionDirectoryPort, SessionSendGatePort } from '@gugu/agent/tools/sessions/directory'
import { canRegisterPeerWait } from '@gugu/agent-store/sessions/session-tools'
import { subscribeSession, type ownerImReplySource } from '@gugu/core/host/sessions'
import type { SqlDataRuntime } from '@gugu/core/data'
type Request = (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
const external = (id: number) => id > 2147483647
type Row = Awaited<ReturnType<SessionDirectoryPort['list']>>[number]

// 普通发送和创建首发共用同一登记逻辑。仅跟踪已取得收据的请求，不跟踪回报或重发消息。
export async function trackExternalDispatch(db: SqlDataRuntime['db'], source: number, target: number,
  value: Record<string, unknown>) {
  const delivery = value.delivery_id ?? value.run_id
  if (!external(target) || value.error || value.dispatch === 'reported' || value.original_dispatch === 'reported' ||
      typeof delivery !== 'string' || !delivery || (value.target_session_id !== undefined && value.target_session_id !== target))
    return value
  try {
    return { ...value, ...await subscribeSession(db, source, target, delivery) }
  } catch {
    return { ...value, tracking: false, tracking_error: '消息已投递，跟踪登记未确认，请用 agent_read 核对进度，勿重复发送。' }
  }
}

export async function bindSessionDirectory(base: SessionDirectoryPort, send: SessionSendGatePort, host: Request,
  db?: SqlDataRuntime['db'],
  imSource?: (identity: Parameters<SessionSendGatePort['commit']>[0], signal: AbortSignal) => ReturnType<typeof ownerImReplySource>) {
  const route = <T>(name: string, args: object, key = '', signal?: AbortSignal, source?: { session_id: number; title: string; runId?: string }) =>
    host('agent.external.sessions', { name, args, key, source }, signal) as Promise<T>
  const drivers = await route<string[]>('platforms', {})
  const list = () => route<Row[]>('list', {})
  const key = (identity: { sessionId: string; runId: string }, call: string) =>
    JSON.stringify([identity.sessionId, identity.runId, call])
  const sessions: SessionDirectoryPort = {
    ...base,
    drivers,
    async list(identity, input, signal) {
      const driver = input.driver ?? 'all'
      const own = driver === 'all' || driver === 'gugu' ? await base.list(identity, input, signal) : []
      if (driver === 'gugu' || drivers.length === 1) return own
      return mergeSessionDirectory([...own, ...await list()], input)
    },
    async read(identity, input, signal) {
      if (!external(input.session_id)) return base.read(identity, input, signal)
      const result = await route<Awaited<ReturnType<SessionDirectoryPort['read']>>>('agent_read', input, '', signal)
      if (db && input.view === 'status' && (input.run_id || input.delivery_id) && result && 'snapshot' in result &&
          result.snapshot && !result.snapshot.stale) {
        result.snapshot.can_wake = typeof result.snapshot.wake_binding === 'string' &&
          await canRegisterPeerWait(db, identity, 'sqlite')
      }
      return result
    },
    async target(identity, id, signal) {
      if (!external(id)) return base.target?.(identity, id, signal) ?? null
      return (await list()).find((row) => row.session_id === id) ?? null
    },
    async receipt(identity, target, call) {
      if (!external(target.session_id)) return base.receipt?.(identity, target, call) ?? null
      return route('receipt', { session_id: target.session_id }, key(identity, call), undefined,
        { session_id:Number(identity.sessionId), title:'', runId:identity.runId })
    },
    async configure(input, scope, call) {
      if (input.action !== 'get') throw new Error('设置变更必须通过会话权限门')
      const value = await route<Record<string, unknown>>(
        'agent_set',
        input,
        key(scope.identity, call.id),
        scope.signal,
      ).catch((): Record<string, unknown> => {
        scope.signal.throwIfAborted()
        return { code: 'settings_read_failed', error: '未能取得会话设置，请先用 agent_list 核对目标及客户端连接，再重新查询' }
      })
      return {
        kind: 'completed',
        successful: !value.error,
        mutated: value.changed === true && !value.replayed,
        value,
      }
    },
  }
  const sessionSend: SessionSendGatePort = {
    async commit(identity, input, request, signal) {
      if (!external(input.session_id)) return send.commit(identity, input, request, signal)
      signal.throwIfAborted()
      const source = imSource ? await imSource(identity, signal)
        : await base.target?.(identity, Number(identity.sessionId), signal)
      signal.throwIfAborted()
      if (!source) return {
        kind: 'completed', successful: false, mutated: false,
        value: { code: 'source_unavailable', error: '来源会话不可用或无法核验 IM 授权，消息未发送。' },
      }
      const requestKey = key(identity, request.toolCallId)
      const sender = { ...source, runId: identity.runId }
      let value: Record<string, unknown>
      try {
        value = await route('agent_send', request.files ? { ...input, files: request.files } : input, requestKey, signal, sender)
      } catch {
        signal.throwIfAborted()
        // 宿主响应中断时可能已经入队。只按原请求键核对，不重放写入，也不把缺少回执当成未发送。
        const receipt = await route<Record<string, unknown> | null>('receipt',
          { session_id: input.session_id }, requestKey, signal, sender).catch(() => null)
        signal.throwIfAborted()
        if (receipt?.target_session_id !== input.session_id || typeof receipt.delivery_id !== 'string' ||
            !receipt.delivery_id || receipt.dispatch !== 'replayed' || receipt.error) {
          return { kind: 'completed', successful: false, mutated: false, value: {
            target_session_id: input.session_id, dispatch: 'unknown', code: 'outcome_unknown',
            error: '未能核对投递结果，请用 agent_read 检查目标会话，勿重复发送。',
          } }
        }
        value = receipt
      }
      return { kind: 'completed', mutated: !value.error, successful: !value.error,
        value: db ? await trackExternalDispatch(db, source.session_id, input.session_id, value) : value }
    },
  }
  return { sessions, sessionSend }
}
