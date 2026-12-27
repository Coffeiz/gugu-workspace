import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { renameSession } from '../../src/server/drivers/acp/dsh/rename.js'

it('DSH 在恢复前和持有会话时核对目录，刷盘失败释放句柄并报告失败', async () => {
  const header = { id: 'example', cwd: tmpdir() }
  const target = { sessionId: header.id, workspace: header.cwd, encoded: Buffer.from('标题').toString('hex') }
  const session = { id: header.id, header: { ...header } }
  const close = vi.fn(async () => {})
  const dispose = vi.fn(async () => {})
  const resume = vi.fn(async () => ({ agent: { session }, dispose }))
  const rename = vi.fn(() => ({ title: '原生标题' }))
  const flush = vi.fn(async () => false)
  const ctx = {
    sessionPersistence: { open: async () => ({ header, close }) },
    agents: { resume }, sessionTitle: { rename }, sessions: { flush },
  }
  await expect(renameSession(ctx, { ...target, workspace: process.cwd() })).rejects.toThrow()
  expect(resume).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
  session.header.cwd = process.cwd()
  await expect(renameSession(ctx, target)).rejects.toThrow()
  expect(rename).not.toHaveBeenCalled()
  expect(dispose).toHaveBeenCalledOnce()
  session.header.cwd = target.workspace
  await expect(renameSession(ctx, target)).rejects.toThrow()
  expect(dispose).toHaveBeenCalledTimes(2)
  flush.mockResolvedValue(true)
  expect(await renameSession(ctx, target)).toBe('原生标题')
  expect(rename).toHaveBeenLastCalledWith(session, '标题')
  expect(dispose).toHaveBeenCalledTimes(3)
})
