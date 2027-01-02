import { verifyStorage } from './storage.js'
// 仅删除已绑定的单个根会话，不级联删除其他会话。由 DSH 持久层负责锁和实际删除。
import { realpath } from 'node:fs/promises'
export const inject = ['sessionPersistence']
interface Persistence {
  capabilities(): { delete: boolean }
  list(): Promise<{ header: { id: string; cwd?: string; origin?: string; parentSession?: string } }[]>
  reserveDeletion(id: string): Promise<{ delete(): Promise<void>; release(): Promise<void> }>
}
export async function removeSession(storage: Persistence, target: { sessionId: string; workspace: string }) {
  const { sessionId, workspace } = target
  if (!storage.capabilities().delete) throw new Error('原生存储不支持删除')
  const lock = await storage.reserveDeletion(sessionId)
  try {
    const rows = await storage.list()
    const header = rows.find(row => row.header.id === sessionId)?.header
    if (!header?.cwd || header.origin === 'subagent' || header.parentSession ||
        rows.some(row => row.header.parentSession === sessionId) ||
        await realpath(header.cwd) !== await realpath(workspace)) throw new Error('会话范围不匹配')
    await lock.delete()
    if ((await storage.list()).some(row => row.header.id === sessionId)) throw new Error('删除未确认')
  } finally {
    await lock.release()
  }
}
export async function apply(ctx: { sessionPersistence: Persistence }, target: { sessionId: string; workspace: string }) {
  try {
    verifyStorage(ctx.sessionPersistence, process.env.GUGU_DSH_SESSIONS)
    await removeSession(ctx.sessionPersistence, target)
    process.stdout.write('gugu-conversations true\n', () => process.exit(0))
  } catch {
    process.exit(1)
  }
}
