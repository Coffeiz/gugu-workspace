import { afterEach, expect, it, vi } from 'vitest'
import { SESSION_IDLE_TTL_MS, SessionPool, type WarmSessionScope } from '../src/server/session-pool.js'
import type { NativeDriverClient } from '../src/server/drivers/native.js'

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
})

it('SESSION_IDLE_TTL_MS 统一为 30 分钟，且空闲到期后自动关闭保活进程', () => {
  expect(SESSION_IDLE_TTL_MS).toBe(30 * 60 * 1000)
  vi.useFakeTimers()
  const pool = new SessionPool()
  const client = fakeClient()
  pool.parkSession('s1', client, baseScope)
  vi.advanceTimersByTime(SESSION_IDLE_TTL_MS - 1)
  expect(client.close).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(client.close).toHaveBeenCalledTimes(1)
})

it('持续对话 takeSession 取消旧定时器，重新 parkSession 会重置 30 分钟 TTL', () => {
  vi.useFakeTimers()
  const pool = new SessionPool()
  const client = fakeClient()
  pool.parkSession('s1', client, baseScope)
  vi.advanceTimersByTime(20 * 60 * 1000)
  const reused = pool.takeSession('s1', baseScope)
  expect(reused).toBe(client)
  vi.advanceTimersByTime(20 * 60 * 1000)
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
