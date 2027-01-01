import { createSubagentDeliveryStore as createStore } from '@gugu/subagent-store/delivery-store'
import type { SubagentDialect } from '@gugu/agent/subagent/state/common'
import type { SubagentRunRegistrar } from '@gugu/agent/subagent/state/delivery'
import { databaseTime, utc } from '@gugu/agent/shared/timestamps'
import { sql, type Kysely, type Transaction } from 'kysely'
import { registerSqliteAgentRun, sessionScope } from './sqlite-admission.js'
import type { Database } from '@gugu/database/schema'

export function createSubagentDeliveryStore(db: Kysely<Database>, secret: string,
  now: () => string = () => new Date().toISOString(), dialect: SubagentDialect,
  registerRun?: SubagentRunRegistrar<Transaction<Database>>) {
  if (dialect === 'postgres') return createStore(db, secret, now, dialect, registerRun)
  return createStore(db, secret, now, dialect, async (tx, child) => {
    await registerRun?.(tx, child)
    const { owner, session: sessionId } = sessionScope(child.ownerId, Number(child.sessionId))
    const timestamp = databaseTime(utc(now()), 'sqlite')
    // 委派正文由加密执行记录保存，消息仅用作普通 Run 的准入锚点。
    const { rows: [message] } = await sql<{ id: number; message_seq: number }>`
      INSERT INTO agent_messages (session_id,message_seq,role,content,created_at)
      SELECT id,last_message_seq+1,'user','子 Agent 委派',${timestamp}
      FROM agent_sessions WHERE id=${sessionId} AND user_id=${owner} AND source='subagent'
        AND active_run_id IS NULL RETURNING id,message_seq`.execute(tx)
    if (!message) throw new Error('子会话无法登记运行')
    await registerSqliteAgentRun(tx, child,
      message.id, message.message_seq, timestamp)
  })
}
