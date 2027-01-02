import { verifyStorage } from './storage.js'
// 独立加载到 DSH 的只读插件。只输出对话与工具卡，不传递系统提示、推理或请求元数据。
import { realpath } from 'node:fs/promises'
import type { AgentMessage } from '../../../../shared/ir.js'
import type { ExternalToolCard } from '../../../../shared/ui.js'

export const inject = ['sessionPersistence']

interface Message {
  content: { type: string; text?: string }[]
  source?: { kind: string; callId?: string }
  isError?: boolean
}
interface Snapshot {
  events: {
    type: string
    seq: number
    time: number
    data: Partial<Message> & { message?: Message; callId?: string; name?: string; arguments?: string }
  }[]
}
interface Persistence {
  open(id: string, mode: 'read'): Promise<{
    header: { id: string; cwd?: string; origin?: string }
    read(offset: number): Promise<Snapshot>
    close(): Promise<void>
  }>
}
interface Target { sessionId: string; workspace: string }

// sessionQuery.readSession 会先枚举所有持久化会话。按 ID 打开只读句柄，先核对头部再读取事件。
export async function readHistory(storage: Persistence, target: Target) {
  const handle = await storage.open(target.sessionId, 'read')
  try {
    const session = handle.header
    if (session.id !== target.sessionId || session.origin === 'subagent' || !session.cwd ||
        await realpath(session.cwd) !== await realpath(target.workspace)) throw new Error('原生会话不匹配')
    return projectHistory((await handle.read(0)).events)
  } finally {
    await handle.close()
  }
}

function projectHistory(events: Snapshot['events']) {
  const items: AgentMessage[] = []
  const calls = new Map<string, ExternalToolCard>()
  for (const { type, seq, time, data } of events) {
    if (!['user/message', 'assistant/message', 'tool/call', 'tool/result'].includes(type)) continue
    const createdAt = new Date(time).toISOString()
    const id = 'dsh-' + seq
    if (type === 'tool/call') {
      if (!data.callId || !data.name) continue
      const card: ExternalToolCard = { toolId: data.callId, title: data.name, toolName: data.name, input: data.arguments,
        status: 'unknown', startedAt: createdAt, updatedAt: createdAt }
      calls.set(data.callId, card)
      items.push({ id, role: 'tool', content: [], tools: [card], createdAt })
      continue
    }
    const user = type === 'user/message'
    // DSH 也把工作区指令、技能目录等注入内容记为 user/message。
    if (user && data.source?.kind !== 'user') continue
    const message = user ? data : data.message
    const text = message?.content?.map(block => block.type === 'text' ? block.text : '').join('') ?? ''
    if (type === 'tool/result') {
      const call = calls.get(message?.source?.callId ?? '')
      if (call) {
        call.status = message?.isError ? 'failed' : 'completed'
        call.summary = text
        call.updatedAt = createdAt
        calls.delete(call.toolId)
      }
    } else if (text) {
      items.push({ id, role: user ? 'user' : 'assistant', createdAt, content: [{ type: 'text', text }] })
    }
  }
  return items
}

export async function apply(ctx: { sessionPersistence: Persistence }, target: Target) {
  try {
    verifyStorage(ctx.sessionPersistence, process.env.GUGU_DSH_SESSIONS)
    const items = await readHistory(ctx.sessionPersistence, target)
    process.stdout.write('gugu-history ' + JSON.stringify(items) + '\n', () => process.exit(0))
  } catch {
    process.exit(1)
  }
}
