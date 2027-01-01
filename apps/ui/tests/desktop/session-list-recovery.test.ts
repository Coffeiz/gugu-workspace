// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { listDesktopChatSessions } from '@desktop/shell/agent-chat'
import { accountBoundaryEpoch } from '@/utils/accountBoundary'

const closed = { ok: false, error: { code: 'closed', message: '尚未就绪' } }
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('不同时间进入的订阅者共用宿主恢复请求，恢复后可独立更新且不复用旧列表', async () => {
  vi.useFakeTimers()
  const agentSessions = vi.fn().mockResolvedValueOnce(closed).mockResolvedValue({ ok: true, result: [{ id: 3 }] })
  vi.stubGlobal('guguDesktop', { agentSessions })
  const first = listDesktopChatSessions()
  await vi.advanceTimersByTimeAsync(150)
  const second = listDesktopChatSessions()
  const third = listDesktopChatSessions()
  await vi.advanceTimersByTimeAsync(1000)
  const [a,b,c] = await Promise.all([first, second, third])
  expect(agentSessions).toHaveBeenCalledTimes(2)
  a.splice(0)
  expect(b).toEqual([{ id: 3 }])
  expect(c).toEqual(b)
  await listDesktopChatSessions()
  expect(agentSessions).toHaveBeenCalledTimes(3)
})

it('切换账号后旧的重试不能读取新账号会话', async () => {
  vi.useFakeTimers()
  const agentSessions = vi.fn().mockResolvedValueOnce(closed).mockResolvedValue({ ok: true, result: [] })
  vi.stubGlobal('guguDesktop', { agentSessions })
  const first = expect(listDesktopChatSessions()).rejects.toMatchObject({ code: 'session_changed' })
  await vi.advanceTimersByTimeAsync(100)
  accountBoundaryEpoch.value++
  await expect(listDesktopChatSessions()).resolves.toEqual([])
  await vi.advanceTimersByTimeAsync(1000)
  await first
  expect(agentSessions).toHaveBeenCalledTimes(2)
})
