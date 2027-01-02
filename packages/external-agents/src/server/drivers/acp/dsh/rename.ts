import { verifyStorage } from './storage.js'
// 只通过 DSH 标题服务写入事件，不直接修改历史文件，也不向模型投递消息。
import { realpath } from 'node:fs/promises'

export const inject = ['sessionPersistence', 'agents', 'sessionTitle', 'sessions']
interface Session { id: string; cwd?: string; origin?: string; parentSession?: string }
interface Context {
  sessionPersistence: { open(id: string, mode: 'read'): Promise<{ header: Session; close(): Promise<void> }> }
  agents: { resume(options: { resumeSessionId: string; agentOptions: object }): Promise<{
    agent: { session: { id: string; header: Session } }; dispose(): Promise<void>
  }> }
  sessionTitle: { rename(session: { id: string }, title: string): { title: string } }
  sessions: { flush(session: { id: string }): Promise<boolean> }
}
interface Target { sessionId: string; workspace: string; encoded: string }

export async function renameSession(ctx: Context, { sessionId, workspace, encoded }: Target) {
  const title = Buffer.from(encoded, 'hex').toString().trim()
  if (!title || title.length > 200) throw new Error()
  const check = async (header: Session) => {
    if (header.id !== sessionId || header.origin === 'subagent' || header.parentSession || !header.cwd ||
        await realpath(header.cwd) !== await realpath(workspace)) throw new Error('原生会话不匹配')
  }
  const file = await ctx.sessionPersistence.open(sessionId, 'read')
  try {
    await check(file.header)
  } finally {
    await file.close()
  }
  const handle = await ctx.agents.resume({ resumeSessionId: sessionId, agentOptions: {} })
  try {
    const session = handle.agent.session
    if (session.id !== sessionId) throw new Error()
    await check(session.header)
    const result = ctx.sessionTitle.rename(session, title)
    if (!result.title || !await ctx.sessions.flush(session)) throw new Error('原生标题未保存')
    return result.title
  } finally {
    await handle.dispose()
  }
}
export async function apply(ctx: Context, target: Target) {
  try {
    verifyStorage(ctx.sessionPersistence, process.env.GUGU_DSH_SESSIONS)
    const title = await renameSession(ctx, target)
    process.stdout.write('gugu-rename ' + JSON.stringify(title) + '\n', () => process.exit(0))
  } catch {
    process.exit(1)
  }
}
