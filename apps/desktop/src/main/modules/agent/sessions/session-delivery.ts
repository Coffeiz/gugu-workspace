import { transferDigest, withTransferStorage } from '@gugu/agent-store/subagent/transfer'
import { inboxReceipt, prepareInboxDelivery, saveInboxDelivery, saveSessionReport } from '@gugu/agent-store/sessions/reports'
import { createSqliteAgentExecutionPhaseReader, subscribeSession } from '@gugu/core/host/sessions'
import { desktopSessionDeliveryTarget } from '@gugu/agent-store/sessions/session-tools'
import { randomUUID } from 'node:crypto'
import { sql } from 'kysely'
import { CoreError, dataContext } from '@gugu/core/contracts'
import { databaseTime, nowUtc } from '@gugu/core/data'
import type { SqlDataRuntime } from '@gugu/core/data'
import { describeSessionSendTarget, type SessionDirectoryPort, type SessionSendGatePort } from '@gugu/agent/tools/sessions/directory'

export function createDesktopSessionDelivery(db: SqlDataRuntime['db'],
  wake: () => void,
  settleExpiredTarget?: (ownerId: string, targetId: number) => Promise<boolean>,
  reports?: { secret: string; wake(recipient: {ownerId:string;sessionId:string;runId:string}): void },
  native?: { title:string; driver:string },
  storageRoot = '',
): { receipt: NonNullable<SessionDirectoryPort['receipt']>; sessionSend: SessionSendGatePort } {
  const find: NonNullable<SessionDirectoryPort['receipt']> = async (sender, target, callId) => {
    const row = await inboxReceipt(db, sender, callId, target.session_id)
    return row?.same_payload ? { message_id: Number(row.message_id), run_id: row.target_run_id, original_dispatch: row.dispatch } : null
  }
  const sessionSend: SessionSendGatePort = {
    async commit(sender, input, request, signal) {
      const owner = dataContext(sender.ownerId).ownerId.replaceAll('-', '')
      signal.throwIfAborted()
      const targetId = input.session_id
      const toolCallId = request.toolCallId
      if (Number(sender.sessionId) === targetId)
        return { kind: 'completed', successful: false, mutated: false, value: { error: '不能向当前会话发送消息' } }
      if (input.if_busy !== 'queue' && settleExpiredTarget) {
        const phases = await createSqliteAgentExecutionPhaseReader(db)([targetId], sender.ownerId)
        if (phases.get(targetId) !== 'idle') await settleExpiredTarget(sender.ownerId, targetId).catch(() => false)
      }
      const result = await withTransferStorage({ db, root: storageRoot, backend: 'sqlite' }, sender.ownerId, request.files, signal,
        attach => db.transaction().execute(async tx => {
        const { rows: [target] } = await sql<{ title: string | null; seq: number }>`SELECT s.title,
          max(s.last_message_seq,coalesce((SELECT max(m.message_seq) FROM agent_messages m WHERE m.session_id=s.id),0)) AS seq
          FROM agent_sessions s WHERE s.id=${targetId} AND s.user_id=${owner}
          ${request.files ? sql`AND s.chat_type IS NULL AND NOT EXISTS (SELECT 1 FROM desktop_im_sessions im
            WHERE im.owner_id=s.user_id AND im.session_id=s.id)` : sql``}
          AND (${native
            ? sql`(s.source IS NULL OR s.source='web') AND s.chat_type IS NULL AND NOT EXISTS
              (SELECT 1 FROM desktop_im_sessions im WHERE im.owner_id=s.user_id AND im.session_id=s.id)`
            : desktopSessionDeliveryTarget}
            ${native ? sql`OR EXISTS (SELECT 1 FROM agent_inbox_deliveries d JOIN desktop_im_sessions im
              ON im.session_id=s.id AND im.owner_id=s.user_id
              WHERE d.session_id=s.id AND d.target_run_id=${sender.runId} AND d.target_session_id=${Number(sender.sessionId)}
              AND d.native_owner=s.user_id AND d.dispatch IN ('started','queued')
              AND d.im_binding=json_array(im.platform,im.connection_id,s.chat_type))` : sql``})`.execute(tx)
        const current = target && describeSessionSendTarget(input, { session_id: targetId, title: target.title || '未命名对话', source: null })
        if (native && (!target || !current)) return {code:'target_unavailable',error:'目标会话不可访问'}
        if (!target || !current) throw new CoreError('conflict', '目标会话不可用或已变化')
        const source = native ? { title:native.title, source:native.driver, message_id:null } : (await sql<{ title: string | null; source: string | null; message_id: number | null }>`
          SELECT s.title,s.source,(SELECT user_message_id FROM agent_run_admissions a WHERE a.user_id=s.user_id
            AND a.session_id=s.id AND a.run_id=${sender.runId}) AS message_id
          FROM agent_sessions s WHERE s.id=${sender.sessionId} AND s.user_id=${owner}`.execute(tx)).rows[0]
        if (!source) throw new CoreError('conflict', '来源会话不可用')
        const plan = await prepareInboxDelivery(tx, sender, toolCallId, targetId, input.message, request.files)
        if (plan.error) return { error: plan.error, code: plan.code }
        if (plan.replay) {
          const row = plan.replay
          return { target_session_id: targetId, message_id: Number(row.message_id), dispatch: 'replayed' as const,
            original_dispatch: row.dispatch, delivery_id: row.target_run_id,
            ...(row.dispatch === 'reported' ? { tracking: false } : { run_id: row.target_run_id,
              ...native ? {tracking:false} : await subscribeSession(tx, Number(sender.sessionId), targetId, row.target_run_id) }) }
        }
        if (input.if_busy !== 'queue') {
          const phases = await createSqliteAgentExecutionPhaseReader(tx)([targetId], sender.ownerId)
          if (phases.get(targetId) !== 'idle') return null
        }
        const runId = randomUUID()
        const route = plan.recipient
        const now = nowUtc()
        const timestamp = databaseTime(now, 'sqlite')
        const subagent = native ? undefined : (await sql<{ child_id: string }>`
          SELECT child_id FROM agent_subagent_bindings
          WHERE owner_id=${sender.ownerId} AND parent_session_id=${String(targetId)} AND child_session_id=${Number(sender.sessionId)}
          LIMIT 1`.execute(tx)).rows[0]
        const content = JSON.stringify([{ type: 'agent-message', transfer_digest: transferDigest(request.files), from_session_id: Number(sender.sessionId),
          from_session_title: source.title, from_source: source.source, ...(native && { from_agent: native.driver }),
          ...(subagent && { from_subagent_id: subagent.child_id }),
          from_message_id: source.message_id, sent_at: now },
        { type: 'text', text: input.message }])
        const inserted = await sql<{ id: number }>`INSERT INTO agent_messages
          (session_id,message_seq,role,content,content_json,origin,run_id,created_at,sent_at)
          VALUES(${targetId},${target.seq + 1},'user',${input.message},${content},'agent',${route ? 'report:' + runId : runId},${timestamp},${timestamp})
          RETURNING id`.execute(tx)
        const messageId = inserted.rows[0]!.id
        const files = await attach(tx, messageId)
        await sql`UPDATE agent_sessions SET last_message_seq=${target.seq + 1},updated_at=${timestamp}
          WHERE id=${targetId} AND user_id=${owner}`.execute(tx)
        if (route) {
          if (!reports) throw new CoreError('conflict', '回报通道不可用')
          return { target_session_id: targetId, recipient: route,
            ...await saveSessionReport(tx, reports.secret, sender, route, toolCallId, messageId, runId, input.message, files) }
        }
        await saveInboxDelivery(tx, sender, toolCallId, targetId, messageId, runId, 'queued')
        return { target_session_id: targetId, message_id: messageId, dispatch: 'queued' as const, run_id: runId,
          ...native ? {tracking:false} : await subscribeSession(tx, Number(sender.sessionId), targetId, runId) }
      }))
      if (!result) return { kind: 'completed', successful: false, mutated: false,
        value: { code: 'busy', error: '目标会话忙碌，消息未投递' } }
      if ('error' in result)
        return { kind: 'completed', successful: false, mutated: false, value: result }
      if (result.dispatch === 'reported') {
        // 关联回报只交给派单运行。IM 出站由来源会话的最终回复负责。
        const { recipient, ...value } = result
        reports!.wake(recipient)
        return { kind: 'completed', successful: true, mutated: true, value }
      }
      if (result.dispatch === 'queued') wake()
      return { kind: 'completed', successful: true, mutated: result.dispatch === 'queued', value: result }
    },
  }
  return { receipt: find, sessionSend }
}
