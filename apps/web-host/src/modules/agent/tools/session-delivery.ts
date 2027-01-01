import { transferDigest, withTransferStorage } from '@gugu/agent-store/subagent/transfer'
import { boundPostgresSession } from '@gugu/agent-store/subagent/session-binding'
import { inboxReceipt, prepareInboxDelivery, saveInboxDelivery, saveSessionReport } from '@gugu/agent-store/sessions/reports'
import { subscribeSession } from '@gugu/core/agent-sessions'
import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import type { RunIdentity } from '@gugu/agent/models'
import type { SessionDirectoryPort, SessionSendGatePort } from '@gugu/agent/tools/sessions/directory'
import type { Database } from '@gugu/core/data'
import type { Kysely } from 'kysely'
import { enqueueAgentRunLocked, type RunModelPin } from '@gugu/agent-store/run/postgres/dispatch'
import { agentRunTransactionQuery, registerAgentRunStartupLocked } from '@gugu/agent-store/run/postgres/start'

export function createPostgresSessionDelivery(options: {
  pool: Pick<Pool, 'query'>
  db: Kysely<Database>
  storageRoot?: string
  dispatchSecret: string
  dispatchTtlSeconds: number
  pin(identity: RunIdentity): Promise<RunModelPin & { accessVersion: string }>
  notify(identity: RunIdentity): Promise<void>
  diagnose?(identity: RunIdentity, phase: string, error: unknown): void
}): { sessionSend: SessionSendGatePort; receipt: NonNullable<SessionDirectoryPort['receipt']> } {
  async function observe<T>(identity: RunIdentity, phase: () => string, work: () => Promise<T>): Promise<T> {
    try { return await work() }
    catch (error) {
      try { options.diagnose?.(identity, phase(), error) } catch { /* 诊断不得影响原始结果。 */ }
      throw error
    }
  }

  return {
    async receipt(sender, target, callId) {
      const row = await observe(sender, () => 'receipt_read', () => inboxReceipt(options.db, sender, callId, target.session_id))
      return row?.same_payload ? { message_id: Number(row.message_id), run_id: row.target_run_id, original_dispatch: row.dispatch } : null
    },
    sessionSend: {
      async commit(sender, input, request, signal) {
        if (Number(sender.sessionId) === input.session_id) {
          signal.throwIfAborted()
          return { kind: 'completed', successful: false, mutated: false, value: { error: '不能向当前会话发送消息' } }
        }
        const identity = { ownerId: sender.ownerId, sessionId: String(input.session_id), runId: randomUUID() }
        const pin = await observe(sender, () => 'model_pin', () => options.pin(identity))
        let phase = 'transaction_begin'
        const result = await observe(sender, () => phase, () =>
          withTransferStorage({ db: options.db, root: options.storageRoot ?? '', backend: 'postgres' }, sender.ownerId, request.files, signal,
          attach => options.db.transaction().execute(async tx => {
          phase = 'transaction_write'
          const readyToCommit = <T>(result: T): T => {
            phase = 'transaction_commit'
            return result
          }
          const subscription = async (run: string) => ({ run_id: run,
            ...await subscribeSession(tx, Number(sender.sessionId), input.session_id, run) })
          const client = agentRunTransactionQuery(tx)
          const callId = request.toolCallId
          const key = JSON.stringify(['agent-send', sender.ownerId, sender.sessionId, sender.runId, sender.roundId, callId])
          await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key])
          const target = (await client.query<{ last_message_seq: string; title: string | null; source:string|null }>(`SELECT last_message_seq,title,source FROM agent_sessions
            WHERE id=$1 AND user_id=$2 AND source IS DISTINCT FROM 'subagent' FOR UPDATE`, [input.session_id, sender.ownerId])).rows[0]
          if (!target || (target.source && target.source !== 'web' &&
              (request.files || !await boundPostgresSession(tx,sender.ownerId,input.session_id))))
            throw new Error('目标会话不可用或已变化')
          const plan = await prepareInboxDelivery(tx, sender, callId, input.session_id, input.message, request.files)
          if (plan.error) return readyToCommit({ error: plan.error, code: plan.code })
          if (plan.replay) {
            const row = plan.replay
            return readyToCommit({ message_id: Number(row.message_id), dispatch: 'replayed' as const,
              original_dispatch: row.dispatch, ...(row.dispatch === 'reported'
                ? { delivery_id: row.target_run_id, tracking: false } : await subscription(row.target_run_id)) })
          }
          const route = plan.recipient
          if (input.if_busy !== 'queue') {
            const busy = await client.query(`SELECT 1 FROM agent_sessions s WHERE s.id=$1 AND s.user_id=$2
              AND (s.execution_state IN ('running','baseline_updating') OR EXISTS (
                SELECT 1 FROM agent_run_dispatch d WHERE d.session_id=s.id AND d.user_id=s.user_id
                AND d.state IN ('selected','queued')))`, [input.session_id, sender.ownerId])
            if (busy.rows.length) return readyToCommit(null)
          }
          const source = (await client.query<{ title: string | null; source: string | null; message_id: number | null }>(`SELECT s.title,s.source,
            (SELECT m.id FROM agent_messages m WHERE m.session_id=s.id AND m.run_id=$3 AND m.role='user'
              ORDER BY m.message_seq LIMIT 1) AS message_id
            FROM agent_sessions s WHERE s.id=$1 AND s.user_id=$2`, [Number(sender.sessionId), sender.ownerId, sender.runId])).rows[0]
          if (!source) throw new Error('来源会话不可用')
          const updated = await client.query<{ last_message_seq: string; sent_at: string | Date }>(`UPDATE agent_sessions
            SET last_message_seq=last_message_seq+1,updated_at=clock_timestamp() WHERE id=$1 AND user_id=$2
            RETURNING last_message_seq,updated_at AS sent_at`, [input.session_id, sender.ownerId])
          const { last_message_seq, sent_at } = updated.rows[0]!
          const subagent = (await client.query<{ child_id: string }>(`SELECT child_id FROM agent_subagent_bindings
            WHERE owner_id=$1 AND parent_session_id=$2 AND child_session_id=$3 LIMIT 1`,
          [sender.ownerId, String(input.session_id), Number(sender.sessionId)])).rows[0]
          const content = [{ type: 'agent-message', transfer_digest: transferDigest(request.files), from_session_id: Number(sender.sessionId),
            from_session_title: source.title, from_source: source.source,
            ...(subagent && { from_subagent_id: subagent.child_id }),
            from_message_id: source.message_id, sent_at: new Date(sent_at).toISOString() },
          { type: 'text', text: input.message }]
          const inserted = await client.query<{ id: number }>(`INSERT INTO agent_messages
            (session_id,message_seq,role,content,content_json,run_id,created_at,sent_at,origin)
            VALUES ($1,$2,'user',$3,$4,$5,$6,$6,'agent') RETURNING id`,
          [input.session_id, last_message_seq, input.message, JSON.stringify(content), route ? 'report:' + identity.runId : identity.runId, sent_at])
          const messageId = Number(inserted.rows[0]?.id)
          const files = await attach(tx, messageId)
          if (route) return readyToCommit(await saveSessionReport(tx, options.dispatchSecret, sender, route,
            callId, messageId, identity.runId, input.message, files))
          if (!Number.isSafeInteger(messageId) || messageId < 1 || !await registerAgentRunStartupLocked(client, identity))
            throw new Error('无法登记目标会话运行')
          await enqueueAgentRunLocked(client, options.dispatchSecret, identity, {
            v: 2, source: 'web', userMessageId: messageId, locale: null, origin: null, accessVersion: pin.accessVersion,
            model: { modelIdentity: pin.modelIdentity, accessScopeHash: pin.accessScopeHash },
          }, options.dispatchTtlSeconds)
          const state = await client.query<{ state: string }>('SELECT state FROM agent_run_dispatch WHERE user_id=$1 AND session_id=$2 AND run_id=$3',
            [identity.ownerId, input.session_id, identity.runId])
          const dispatch = state.rows[0]?.state === 'queued' ? 'queued' as const : 'started' as const
          await saveInboxDelivery(tx, sender, callId, input.session_id, messageId, identity.runId, dispatch)
          return readyToCommit({ ...await subscription(identity.runId), message_id: messageId, dispatch })
        })))
        if (!result) return { kind: 'completed', successful: false, mutated: false,
          value: { code: 'busy', error: '目标会话忙碌，消息未投递' } }
        if ('error' in result)
          return { kind: 'completed', successful: false, mutated: false, value: result }
        if (result.dispatch !== 'replayed') await observe(sender, () => 'notify', () => options.notify(identity))
        return { kind: 'completed', successful: true, mutated: result.dispatch !== 'replayed',
          value: { target_session_id: input.session_id, ...result } }
      },
    },
  }
}
