import { RecheckRequired } from '../src/server/codex-home.js'
import { ConnectionManager } from '../src/server/connection-manager.js'
import { LoginRequired, Missing, NativeDriverClient, NotActivated } from '../src/server/drivers/native.js'
import { afterEach, expect, it, vi } from 'vitest'
import { UsageCache } from '../src/server/usage-cache.js'
import type { HarnessUsage } from '../src/shared/ui.js'

const balance = (amount: number): HarnessUsage => ({
  type: 'balance', wallets: [{ currency: 'CNY', balance: amount, bonus: false }],
})

afterEach(() => vi.useRealTimers())

it('到期立即返回旧值，后台只读一次，按完成时间重新计时', async () => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<HarnessUsage>()
  const load = vi.fn(() => pending.promise)
  const cache = new UsageCache(180000, load, vi.fn())
  cache.publish(balance(5))
  await vi.advanceTimersByTimeAsync(179999)
  expect(cache.read().refreshing).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(cache.read()).toMatchObject({ usage: balance(5), refreshing: true })
  cache.read(true)
  expect(load).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(5000)
  pending.resolve(balance(4))
  await vi.advanceTimersByTimeAsync(0)
  expect(cache.read()).toMatchObject({ usage: balance(4), refreshing: false, nextAt: Date.now() + 180000 })
})

it('退避保留余额，十五分钟后标记过期，手动成功后清除失败标记', async () => {
  vi.useFakeTimers()
  const load = vi.fn<() => Promise<HarnessUsage | undefined>>().mockRejectedValue(new Error())
  const cache = new UsageCache(300000, load, vi.fn())
  cache.publish(balance(3))
  await vi.advanceTimersByTimeAsync(300000)
  for (const delay of [15000, 60000, 180000, 180000]) {
    expect(cache.read().refreshing).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(cache.read()).toMatchObject({ failed: true, refreshing: false, nextAt: Date.now() + delay, usage: balance(3) })
    await vi.advanceTimersByTimeAsync(delay)
  }
  await vi.advanceTimersByTimeAsync(165000)
  expect(cache.read().expired).toBe(true)
  await vi.advanceTimersByTimeAsync(0)
  load.mockResolvedValueOnce(balance(1))
  cache.read(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(cache.read()).toMatchObject({ expired: false, failed: false, usage: balance(1) })
})

it('推送优于迟到的请求，关闭后旧请求不再发出通知', async () => {
  vi.useFakeTimers()
  const gate = Promise.withResolvers<HarnessUsage>()
  const changed = vi.fn()
  const cache = new UsageCache(120000, () => gate.promise, changed)
  cache.read()
  cache.publish(balance(1))
  gate.resolve(balance(2))
  await vi.advanceTimersByTimeAsync(0)
  expect(cache.read().usage).toEqual(balance(1))
  cache.read(true)
  cache.close()
  changed.mockClear()
  await vi.advanceTimersByTimeAsync(0)
  expect(changed).not.toHaveBeenCalled()
  expect(cache.snapshot().usage).toBeUndefined()
})

it('管理连接接收主动额度，身份过期后旧连接无法重新填充缓存', async () => {
  const manager = new ConnectionManager('codex', () => {})
  vi.spyOn(NativeDriverClient.prototype, 'probe').mockResolvedValue({ instance: 'one', version: '1' })
  vi.spyOn(NativeDriverClient.prototype, 'readUsage').mockRejectedValue(new LoginRequired())
  try {
    const { client } = await manager.get()
    client?.onUsage?.(balance(8))
    expect(manager.usage()?.usage).toEqual(balance(8))
    manager.usage(true)
    await vi.waitFor(() => expect(manager.snapshot?.status.state).toBe('needs_login'))
    client?.onUsage?.(balance(9))
    expect(manager.usageState).toBeUndefined()
  } finally {
    manager.close()
    vi.restoreAllMocks()
  }
})

it.each(['codex', 'antigravity', 'workbuddy', 'dsh'] as const)('%s 短暂中断合并重试，不弹授权、不发布中间错误', async driver => {
  vi.useFakeTimers()
  const update = vi.fn()
  const manager = new ConnectionManager(driver, update)
  const probe = vi.spyOn(NativeDriverClient.prototype, 'probe')
    .mockResolvedValueOnce({ instance: 'old', version: '1' })
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({ instance: 'new', version: '1' })
  try {
    const first = await manager.get()
    update.mockClear()
    first.client!.onDisconnect!()
    const pending = manager.get()
    expect(manager.get()).toBe(pending)
    await vi.advanceTimersByTimeAsync(999)
    expect(manager.snapshot).toBeUndefined()
    expect(update).not.toHaveBeenCalled()
    expect(first.client!.usable).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect((await pending).instance).toBe('new')
    expect(probe.mock.calls.map(([login]) => login)).toEqual([false, false, false])
    expect(update).toHaveBeenCalledOnce()
    expect(manager.publishUsage('old', balance(5))).toBe(false)
  } finally {
    manager.close()
    vi.restoreAllMocks()
  }
})

it('Codex 配置变动触发即时复核，复核确认退出才提示登录', async () => {
  vi.useFakeTimers()
  const manager = new ConnectionManager('codex', vi.fn())
  const probe = vi.spyOn(NativeDriverClient.prototype, 'probe').mockResolvedValue({ instance: 'same', version: '1' })
  vi.spyOn(NativeDriverClient.prototype, 'readUsage').mockRejectedValue(new RecheckRequired())
  try {
    await manager.get()
    manager.usage()
    await vi.advanceTimersByTimeAsync(0)
    expect(probe).toHaveBeenCalledTimes(2)
    expect((await manager.get()).status.state).toBe('available')
    await vi.advanceTimersByTimeAsync(30000)
    probe.mockRejectedValueOnce(new LoginRequired())
    manager.usage()
    await vi.advanceTimersByTimeAsync(0)
    expect(manager.snapshot?.status.state).toBe('needs_login')
  } finally {
    manager.close()
    vi.restoreAllMocks()
  }
})

it.each([
  ['codex', 'discovery', new Missing(), 'not_installed'],
  ['workbuddy', 'version', new Error(), 'error'],
  ['workbuddy', 'startup', new Error(), 'error'],
  ['workbuddy', 'handshake', new Error(), 'error'],
] as const)('%s 初次探测在 %s 失败后，10 秒补测一次并保留手动入口', async (driver, stage, error, state) => {
  vi.useFakeTimers()
  const manager = new ConnectionManager(driver, vi.fn())
  const probe = vi.spyOn(NativeDriverClient.prototype, 'probe').mockRejectedValue(error)
  vi.spyOn(NativeDriverClient.prototype, 'probeStage', 'get').mockReturnValue(stage)
  try {
    expect((await manager.get()).status.state).toBe(state)
    await vi.advanceTimersByTimeAsync(9999)
    expect(probe).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(probe).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(600000)
    expect(probe).toHaveBeenCalledTimes(2)
    await manager.get(true)
    expect(probe).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(600000)
    expect(probe).toHaveBeenCalledTimes(3)
  } finally {
    manager.close()
    vi.restoreAllMocks()
  }
})

it.each([new LoginRequired(), new NotActivated()])('需要登录或首次授权时保持等待，直到用户主动操作', async error => {
  vi.useFakeTimers()
  const manager = new ConnectionManager('workbuddy', vi.fn())
  const probe = vi.spyOn(NativeDriverClient.prototype, 'probe').mockRejectedValue(error)
  try {
    await manager.get()
    await vi.advanceTimersByTimeAsync(600000)
    expect(probe.mock.calls).toEqual([[false]])
    await manager.get(true, false, true)
    expect(probe.mock.calls).toEqual([[false], [true]])
  } finally {
    manager.close()
    vi.restoreAllMocks()
  }
})

it('健康检查发现连接断开后沿用有限重连，耗尽后保留最后的原因', async () => {
  vi.useFakeTimers()
  const manager = new ConnectionManager('codex', vi.fn())
  const probe = vi.spyOn(NativeDriverClient.prototype, 'probe')
    .mockResolvedValueOnce({ instance: 'first', version: '1' }).mockRejectedValue(new Error())
  vi.spyOn(NativeDriverClient.prototype, 'probeStage', 'get').mockReturnValue('handshake')
  const health = vi.spyOn(NativeDriverClient.prototype, 'checkHealth').mockRejectedValue(new Error())
  try {
    await manager.get()
    await vi.advanceTimersByTimeAsync(119999)
    expect(health).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(health).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(14000)
    expect(probe).toHaveBeenCalledTimes(5)
    expect(manager.snapshot?.status).toMatchObject({ state: 'error', failureStage: 'handshake' })
    await vi.advanceTimersByTimeAsync(600000)
    expect(probe).toHaveBeenCalledTimes(5)
  } finally {
    manager.close()
    vi.restoreAllMocks()
  }
})
