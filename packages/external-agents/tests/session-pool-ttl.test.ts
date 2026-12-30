import { afterEach, expect, it, vi } from 'vitest'
import { SESSION_IDLE_TTL_MS, SessionPool, type WarmSessionScope } from '../src/server/session-pool.js'
import { NativeDriverClient } from '../src/server/drivers/native.js'

const baseScope: WarmSessionScope = {
  driver: 'antigravity',
  instance: 'inst-1',
  workspace: 'ws-1',
  identity: 'id-1',
  approval: 'confirm',
  mcpEnabled: true,
  mcpGeneration: 'gen-1',
}

function fakeClient() {
  return {
    usable: true,
    onDisconnect: undefined as (() => void) | undefined,
    close: vi.fn(),
  } as unknown as NativeDriverClient & { close: ReturnType<typeof vi.fn>; usable: boolean }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('SESSION_IDLE_TTL_MS 统一为 10 分钟，且空闲到期后自动关闭保活进程', () => {
  expect(SESSION_IDLE_TTL_MS).toBe(10 * 60 * 1000)
  vi.useFakeTimers()
  const pool = new SessionPool()
  const client = fakeClient()
  pool.parkSession('s1', client, baseScope)
  vi.advanceTimersByTime(SESSION_IDLE_TTL_MS - 1)
  expect(client.close).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(client.close).toHaveBeenCalledTimes(1)
})

it('持续对话 takeSession 取消旧定时器，重新 parkSession 会重置 10 分钟 TTL', () => {
  vi.useFakeTimers()
  const pool = new SessionPool()
  const client = fakeClient()
  pool.parkSession('s1', client, baseScope)
  vi.advanceTimersByTime(5 * 60 * 1000)
  const reused = pool.takeSession('s1', baseScope)
  expect(reused).toBe(client)
  vi.advanceTimersByTime(5 * 60 * 1000)
  expect(client.close).not.toHaveBeenCalled()
  pool.parkSession('s1', client, baseScope)
  vi.advanceTimersByTime(SESSION_IDLE_TTL_MS - 1)
  expect(client.close).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(client.close).toHaveBeenCalledTimes(1)
})

it('权限、工作区、MCP 代次或实例变化时立即回收，不跨范围复用', () => {
  const pool = new SessionPool()
  for (const patch of [
    { approval: 'auto' as const },
    { mcpEnabled: false },
    { mcpGeneration: 'gen-2' },
    { workspace: 'ws-2' },
    { instance: 'inst-2' },
  ]) {
    const client = fakeClient()
    pool.parkSession('s1', client, baseScope)
    expect(pool.takeSession('s1', { ...baseScope, ...patch })).toBeUndefined()
    expect(client.close).toHaveBeenCalledTimes(1)
  }
})

it('discard 与 close（退出应用）立即关闭所有已保活会话', () => {
  const pool = new SessionPool()
  const c1 = fakeClient()
  const c2 = fakeClient()
  pool.parkSession('s1', c1, baseScope)
  pool.parkSession('s2', c2, { ...baseScope, driver: 'codex' })
  pool.discard('antigravity')
  expect(c1.close).toHaveBeenCalledTimes(1)
  expect(c2.close).not.toHaveBeenCalled()
  pool.close()
  expect(c2.close).toHaveBeenCalledTimes(1)
})

it('八个会话归还后全局只保留最近三项，领取的会话不会被回收', () => {
  vi.useFakeTimers()
  const pool = new SessionPool()
  const drivers = ['codex', 'antigravity', 'dsh', 'workbuddy'] as const
  const sessions = Array.from({ length: 8 }, (_, index) => ({
    id: String(index), client: fakeClient(), scope: { ...baseScope, driver: drivers[index % drivers.length]! },
  }))
  for (const { id, client, scope } of sessions) pool.parkSession(id, client, scope)
  expect(sessions.map(({ client }) => client.close.mock.calls.length)).toEqual([1, 1, 1, 1, 1, 0, 0, 0])
  const { id, client, scope } = sessions[5]!
  expect(pool.takeSession(id, scope)).toBe(client)
  vi.advanceTimersByTime(11 * 60_000)
  expect(sessions.map(({ client }) => client.close.mock.calls.length)).toEqual([1, 1, 1, 1, 1, 0, 1, 1])
  pool.close()
})

it('补偿休眠后的过期进程，且回拨墙钟不能延长期限', () => {
  vi.useFakeTimers()
  const pool = new SessionPool()
  const expiredWhileSleeping = fakeClient()
  const expiredAfterRollback = fakeClient()
  pool.parkSession('sleep', expiredWhileSleeping, baseScope)
  vi.setSystemTime(Date.now() + SESSION_IDLE_TTL_MS)
  pool.sweep()
  expect(expiredWhileSleeping.close).toHaveBeenCalledOnce()

  pool.parkSession('rollback', expiredAfterRollback, baseScope)
  vi.setSystemTime(Date.now() - SESSION_IDLE_TTL_MS)
  vi.advanceTimersByTime(SESSION_IDLE_TTL_MS)
  expect(expiredAfterRollback.close).toHaveBeenCalledOnce()
  pool.close()
})

it('多个驱动争用预热时只启动一条，在途进程也占名额，领取后不自动补热', async () => {
  const pool = new SessionPool()
  const pending = Promise.withResolvers<{ instance: string; version: string }>()
  const probe = vi.spyOn(NativeDriverClient.prototype, 'probe').mockReturnValue(pending.promise)
  try {
    pool.warm('codex', 'codex-instance', '1')
    pool.warm('antigravity', 'antigravity-instance', '1')
    pool.warm('dsh', 'dsh-instance', '1')
    pool.warmAfterHistory({ driver: 'workbuddy', instance: 'workbuddy-instance', workspace: 'test', identity: 'test' }, '1')
    expect(probe.mock.contexts.map(client => (client as NativeDriverClient).driver)).toEqual(['codex'])
    pending.resolve({ instance: 'codex-instance', version: '1' })
    const client = await pool.takeForHistory({ driver: 'codex', instance: 'codex-instance', workspace: 'test', identity: 'test' })
    expect(client).toBe(probe.mock.contexts[0])
    expect(probe).toHaveBeenCalledOnce()
    client?.close()
  } finally {
    pending.resolve({ instance: 'codex-instance', version: '1' })
    pool.close()
  }
})

it('同一会话重新归还后，旧断线处理器不能关闭当前归还的实例', () => {
  const pool = new SessionPool()
  const client = fakeClient()
  pool.parkSession('s', client, baseScope)
  const previous = client.onDisconnect
  expect(pool.takeSession('s', baseScope)).toBe(client)
  pool.parkSession('s', client, baseScope)
  previous?.()
  expect(client.close).not.toHaveBeenCalled()
  expect(pool.takeSession('s', baseScope)).toBe(client)
  client.close()
})

it('重量和数量独立限制空闲项，借出后不计费，单项超限立即释放', async () => {
  const { IdleResources } = await import('../src/server/idle-resources.js')
  const dropped: string[] = []
  const pool = new IdleResources<string, string>(3, SESSION_IDLE_TTL_MS, value => dropped.push(value), undefined, undefined, 64)
  pool.park('a', 'a', 32)
  pool.park('b', 'b', 32)
  expect(pool.weight).toBe(64)
  pool.park('c', 'c', 1)
  expect(dropped).toEqual(['a'])
  expect(pool.take('b')).toBe('b')
  pool.park('d', 'd', 65)
  expect(dropped).toEqual(['a', 'c', 'd'])
  expect(pool.weight).toBe(0)
})
