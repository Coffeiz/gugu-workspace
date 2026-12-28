import { mergeSessionDirectory } from '@gugu/core/host/tools'
import type { SessionDirectoryPort, SessionSendGatePort } from '@gugu/core/host/tools'
import { subscribeSession, type ownerImReplySource } from '@gugu/core/host/sessions'
import type { SqlDataRuntime } from '@gugu/core/data'
type Request = (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
const external = (id: number) => id > 2147483647
type Row = Awaited<ReturnType<SessionDirectoryPort['list']>>[number]

export async function bindSessionDirectory(base: SessionDirectoryPort, send: SessionSendGatePort, host: Request,
  db?: SqlDataRuntime['db'],
  imSource?: (identity: Parameters<SessionSendGatePort['commit']>[0], signal: AbortSignal) => ReturnType<typeof ownerImReplySource>) {
  const route = <T>(name: string, args: object, key = '', signal?: AbortSignal, source?: { session_id: number; title: string; runId?: string }) =>
    host('agent.external.sessions', { name, args, key, source }, signal) as Promise<T>
  const platforms = await route<string[]>('platforms', {})
  const list = () => route<Row[]>('list', {})
  const key = (identity: { sessionId: string; runId: string }, call: string) =>
    JSON.stringify([identity.sessionId, identity.runId, call])
  const sessions: SessionDirectoryPort = {
    ...base,
    platforms,
    async list(identity, input, signal) {
      const platform = input.platform ?? 'all'
      const own = platform === 'all' || platform === 'gugu' ? await base.list(identity, input, signal) : []
      if (platform === 'gugu' || platforms.length === 1) return own
      return mergeSessionDirectory([...own, ...await list()], input)
    },
    async read(identity, input, signal) {
      if (!external(input.session_id)) return base.read(identity, input, signal)
      return route('session_read', input, '', signal)
    },
    async target(identity, id, signal) {
      if (!external(id)) return base.target?.(identity, id, signal) ?? null
      return (await list()).find((row) => row.session_id === id) ?? null
    },
    async receipt(identity, target, call) {
      if (!external(target.session_id)) return base.receipt?.(identity, target, call) ?? null
      return route('receipt', { session_id: target.session_id }, key(identity, call))
    },
    async configure(input, scope, call) {
      if (input.action !== 'get') throw new Error('设置变更必须通过会话权限门')
      const value = await route<Record<string, unknown>>(
        'session_set',
        input,
        key(scope.identity, call.id),
        scope.signal,
      )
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
      if (!source) throw new Error('来源会话不可用')
      const value = await route<Record<string, unknown>>(
        'session_send',
        input,
        key(identity, request.toolCallId),
        signal, source,
      )
      if (db && !value.error && typeof value.run_id === 'string') {
        try {
          Object.assign(value, await subscribeSession(db, source.session_id, input.session_id, value.run_id, input.notify))
        } catch {
          return { kind: 'completed', mutated: true, successful: true, value: {
            ...value, tracking: false, tracking_error: '消息已投递，跟踪登记未确认，请用 agent_read 核对进度，勿重复发送。',
          } }
        }
      }
      return { kind: 'completed', mutated: !value.error, successful: !value.error, value }
    },
  }
  return { sessions, sessionSend }
}
