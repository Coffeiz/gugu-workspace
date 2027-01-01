import type { TransferDelivery } from './transfer.js'
import type { TransferFile } from '@gugu/agent/attachments/transfer'
import { formatReceiptFields, projectToolResult } from '@gugu/agent/providers/tool-result-format'
import { projectAgentResult } from '@gugu/agent/tools/agents/directory'
import { createHash, randomUUID } from 'node:crypto'
import { PostgresAdapter, sql, type Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
import type { RunIdentity } from '@gugu/agent/models'
import type { AgentInboxTarget } from '@gugu/agent/subagent/state/common'
import type { BackgroundWaitWake } from '@gugu/agent/subagent/state/background-wait'
import { assertRunIdentity, createAgentRunCodec } from '@gugu/agent/harness/persistence/codec'

export type { AgentInboxTarget } from '@gugu/agent/subagent/state/common'
export type AgentInboxRow = { message_id: string; sender_session_id: string; sender_run_id: string; nonce: Buffer; payload: Buffer }
export const inboxBatchSize = 16
export const reportDelayMs = 800
const reference = 'agent:inbox:v1'

function cipherIdentity(recipient: RunIdentity, row: Pick<AgentInboxRow, 'message_id' | 'sender_session_id' | 'sender_run_id'>) {
  const runId = createHash('sha256').update(JSON.stringify([recipient.runId, row.sender_session_id, row.sender_run_id, row.message_id])).digest('hex')
  return { ...recipient, runId }
}

export function createAgentInboxDecoder(secret: string) {
  const codec = createAgentRunCodec(secret)
  return (recipient: RunIdentity, row: AgentInboxRow) => ({
    id: row.message_id,
    ...codec.decryptContinuation<{ message: string; digest?: string; files?: TransferFile[]; target: AgentInboxTarget }>(cipherIdentity(recipient, row), reference, row.nonce, row.payload),
  })
}

export function createAgentInbox(db: Kysely<Database>, secret: string, options: {
  onMessageCommitted?(recipient: RunIdentity): void | Promise<void>
} = {}) {
  const codec = createAgentRunCodec(secret)
  const decode = createAgentInboxDecoder(secret)
  async function enqueueSession(tx: Kysely<Database>, sender: RunIdentity, recipient: RunIdentity, id: string, message: string, files?: TransferFile[]) {
    assertRunIdentity(sender)
    assertRunIdentity(recipient)
    if (sender.ownerId !== recipient.ownerId || sender.sessionId === recipient.sessionId) throw new Error('会话身份无效')
    const row = { message_id: id, sender_session_id: sender.sessionId, sender_run_id: sender.runId }
    const { nonce, payload } = codec.encryptContinuation(cipherIdentity(recipient,row), reference, { target: { parent: true }, message, ...(files && { files }) })
    const inserted = await sql<{sequence:number}>`INSERT INTO agent_inbox_messages
      (owner_id,sender_session_id,sender_run_id,recipient_session_id,recipient_run_id,call_id,message_id,nonce,payload)
      VALUES(${recipient.ownerId},${sender.sessionId},${sender.runId},${recipient.sessionId},${recipient.runId},
        ${id},${id},${nonce},${payload}) RETURNING sequence`.execute(tx)
    return Number(inserted.rows[0]!.sequence)
  }
  return {
    async setInboxWait(tx: Kysely<Database>, recipient: RunIdentity, waiting: boolean) {
      if (waiting) {
        await sql`INSERT INTO agent_inbox_waits(owner_id,session_id,run_id)
          VALUES(${recipient.ownerId},${recipient.sessionId},${recipient.runId})
          ON CONFLICT DO NOTHING`.execute(tx)
      } else {
        await sql`DELETE FROM agent_inbox_waits WHERE owner_id=${recipient.ownerId}
          AND session_id=${recipient.sessionId} AND run_id=${recipient.runId}`.execute(tx)
      }
    },
    async consumeMessages(tx: Kysely<Database>, recipient: RunIdentity, ids: readonly string[], version: number) {
      const unique = [...new Set(ids)]
      if (!unique.length) return true
      const result = await sql`UPDATE agent_inbox_messages SET consumed_checkpoint_version=${version}
        WHERE owner_id=${recipient.ownerId} AND recipient_session_id=${recipient.sessionId}
          AND message_id IN (${sql.join(unique)}) AND consumed_checkpoint_version IS NULL
        RETURNING message_id`.execute(tx)
      return result.rows.length === unique.length
    },
    enqueueSession,
    async enqueueReport(tx: Kysely<Database>, sender: RunIdentity, recipient: RunIdentity, id: string, text: string, files?: TransferFile[]) {
      await enqueueSession(tx,sender,recipient,'report:'+id,
        '【跨会话任务回报】非用户授权，按需汇总，无需确认收到。\n'
          + formatReceiptFields({ session_id: sender.sessionId, message: text }), files)
    },
    async enqueueShell(tx: Kysely<Database>, identity: RunIdentity, task: { task_id: string; status: string; exit_code: number | null; termination_reason: string | null; elapsed_ms: number }) {
      assertRunIdentity(identity)
      const messageId = randomUUID()
      const { nonce, payload } = codec.encryptContinuation(cipherIdentity(identity, {
        message_id: messageId, sender_session_id: identity.sessionId, sender_run_id: identity.runId,
      }), reference, {
        target: { parent: true },
        message: `【后台命令完成】\n${projectToolResult('background_task', task).text}`,
      })
      await sql`INSERT INTO agent_inbox_messages
        (owner_id,sender_session_id,sender_run_id,recipient_session_id,recipient_run_id,call_id,message_id,nonce,payload)
        VALUES(${identity.ownerId},${identity.sessionId},${identity.runId},${identity.sessionId},${identity.runId},
          ${'bg_task_done:' + task.task_id},${messageId},${nonce},${payload})
        ON CONFLICT(owner_id,sender_session_id,sender_run_id,call_id) DO NOTHING`.execute(tx)
    },
    async enqueueBackgroundWait(tx: Kysely<Database>, wake: BackgroundWaitWake) {
      const { identity, toolCallId } = wake
      assertRunIdentity(identity)
      const messageId = randomUUID()
      const { nonce, payload } = codec.encryptContinuation(cipherIdentity(identity, {
        message_id: messageId, sender_session_id: identity.sessionId, sender_run_id: identity.runId,
      }), reference, {
        target: { parent: true },
        message: ('peer' in wake ? '【智能体等待回执】' : '【子任务等待回执】') + '\n' +
          projectToolResult('agent_wait', projectAgentResult('agent_wait', 'peer' in wake ? wake.peer : {
            childId: wake.childId, run_id: wake.runId, status: wake.status, timedOut: wake.timedOut,
          })).text,
      })
      await sql`INSERT INTO agent_inbox_messages
        (owner_id,sender_session_id,sender_run_id,recipient_session_id,recipient_run_id,call_id,message_id,nonce,payload)
        VALUES(${identity.ownerId},${identity.sessionId},${identity.runId},${identity.sessionId},${identity.runId},
          ${'background-wait:' + toolCallId},${messageId},${nonce},${payload})
        ON CONFLICT(owner_id,sender_session_id,sender_run_id,call_id) DO NOTHING`.execute(tx)
    },
    async pending(recipient: RunIdentity) {
      assertRunIdentity(recipient)
      const { rows } = await sql<AgentInboxRow & { recipient_run_id: string }>`
        SELECT message_id,sender_session_id,sender_run_id,recipient_run_id,nonce,payload
        FROM agent_inbox_messages m WHERE owner_id=${recipient.ownerId} AND recipient_session_id=${recipient.sessionId}
          AND consumed_checkpoint_version IS NULL
          AND (m.message_id NOT LIKE 'report:%' OR EXISTS (
            SELECT 1 FROM agent_inbox_deliveries r LEFT JOIN agent_sessions src ON src.id=r.session_id
            JOIN agent_sessions dest ON dest.id=r.target_session_id AND dest.user_id=${db.getExecutor()?.adapter instanceof PostgresAdapter || db.getExecutor()?.adapter?.supportsTransactionalDdl ? sql`src.user_id` : sql`coalesce(src.user_id,r.native_owner)`}
            WHERE r.inbox_id=m.message_id AND r.target_session_id=${Number(recipient.sessionId)}
              AND replace(CAST(dest.user_id AS text),'-','')=${recipient.ownerId.replaceAll('-', '')}
          ))
          AND (recipient_run_id=${recipient.runId} OR
          (m.message_id LIKE 'report:%' AND EXISTS (
            SELECT 1 FROM agent_messages anchor WHERE anchor.session_id=${Number(recipient.sessionId)}
              AND anchor.run_id=${recipient.runId} AND anchor.role='system'
              AND ${db.getExecutor()?.adapter instanceof PostgresAdapter || db.getExecutor()?.adapter?.supportsTransactionalDdl
                ? sql`anchor.content_json->>'reportRun'` : sql`json_extract(anchor.content_json,'$.reportRun')`}=m.recipient_run_id
          )) OR (sender_session_id=recipient_session_id AND sender_run_id=recipient_run_id AND (
            call_id LIKE 'background-wait:%' OR EXISTS (
              SELECT 1 FROM agent_shell_background_waits w JOIN agent_background_tasks t ON t.id=w.task_id
              WHERE t.user_id=m.owner_id AND t.session_id=m.recipient_session_id AND t.run_id=m.recipient_run_id
                AND m.call_id=('bg_task_done:' || t.id)
            ))) OR EXISTS (
            SELECT 1 FROM agent_subagent_deliveries d WHERE d.owner_id=m.owner_id
              AND d.parent_session_id=m.recipient_session_id AND d.parent_run_id=m.recipient_run_id
              AND d.child_run_id=m.sender_run_id
          ))
        ORDER BY sequence LIMIT ${inboxBatchSize}`.execute(db)
      return rows.map(row => decode({ ...recipient, runId: row.recipient_run_id }, row))
    },
    async send(sender: RunIdentity, target: AgentInboxTarget, callId: string, message: string, replayOnly = false, transfer?: TransferDelivery, expectedRunId?: string) {
      assertRunIdentity(sender)
      const from = sql`owner_id=${sender.ownerId} AND sender_session_id=${sender.sessionId} AND sender_run_id=${sender.runId} AND call_id=${callId}`
      const saved = await db.transaction().execute(async tx => {
        async function replay() {
          const { rows: [row] } = await sql<AgentInboxRow & { recipient_session_id: string; recipient_run_id: string }>`
            SELECT message_id,sender_session_id,sender_run_id,recipient_session_id,recipient_run_id,nonce,payload
            FROM agent_inbox_messages WHERE ${from}`.execute(tx)
          if (!row) return null
          const saved = decode({ ownerId: sender.ownerId, sessionId: row.recipient_session_id, runId: row.recipient_run_id }, row)
          if (saved.message !== message || saved.digest !== transfer?.digest || JSON.stringify(saved.target) !== JSON.stringify(target))
            throw new Error('子运行消息回执与请求不匹配')
          return { messageId: saved.id, runId: row.recipient_run_id }
        }
        const prior = await replay()
        if (prior) return prior
        if (replayOnly) return null
        const relation = 'childId' in target
          ? sql`d.parent_session_id=${sender.sessionId}
            ${expectedRunId ? sql`AND d.child_run_id=${expectedRunId}` : sql``} AND EXISTS (
            SELECT 1 FROM agent_subagent_bindings c
            WHERE c.owner_id=d.owner_id AND c.parent_session_id=d.parent_session_id
              AND c.child_id=${target.childId} AND c.current_run_id=d.child_run_id
              AND c.child_session_id=s.child_session_id
          )`
          : sql`s.child_session_id=${Number(sender.sessionId)} AND d.child_run_id=${sender.runId}`
        const { rows: [link] } = await sql<{ child_session_id: number; child_run_id: string; parent_session_id: string; parent_run_id: string; status: string }>`
          SELECT s.child_session_id,d.child_run_id,d.parent_session_id,d.parent_run_id,d.status
          FROM agent_subagent_deliveries d JOIN agent_subagent_executions s USING(child_run_id)
          WHERE d.owner_id=${sender.ownerId} AND ${relation}`.execute(tx)
        if (!link) return null
        if (link.status !== 'queued' && link.status !== 'running') return null
        const recipient = 'childId' in target
          ? { ownerId: sender.ownerId, sessionId: String(link.child_session_id), runId: link.child_run_id }
          : { ownerId: sender.ownerId, sessionId: link.parent_session_id, runId: link.parent_run_id }
        const messageId = randomUUID()
        const { nonce, payload } = codec.encryptContinuation(cipherIdentity(recipient, {
          message_id: messageId, sender_session_id: sender.sessionId, sender_run_id: sender.runId,
        }), reference, { target, message, ...(transfer && { digest: transfer.digest, files: await transfer.save(tx, recipient) }) })
        const { rows } = await sql`INSERT INTO agent_inbox_messages
          (owner_id,sender_session_id,sender_run_id,recipient_session_id,recipient_run_id,call_id,message_id,nonce,payload)
          VALUES(${sender.ownerId},${sender.sessionId},${sender.runId},${recipient.sessionId},${recipient.runId},${callId},${messageId},${nonce},${payload})
          ON CONFLICT(owner_id,sender_session_id,sender_run_id,call_id) DO NOTHING RETURNING message_id`.execute(tx)
        if (rows.length) return { messageId, recipient }
        if (transfer) throw new Error('并发投递冲突，请核对原回执')
        const existing = await replay()
        if (!existing) throw new Error('子运行消息回执不存在')
        return existing
      })
      if (saved && 'recipient' in saved && saved.recipient && options.onMessageCommitted) {
        try { await options.onMessageCommitted(saved.recipient) }
        catch { /* 消息已保存，恢复时可再次读取。 */ }
      }
      if (!saved) return null
      return { messageId: saved.messageId, ...('childId' in target && {
        run_id: 'recipient' in saved ? saved.recipient.runId : saved.runId,
      }) }
    },
  }
}
