import { randomUUID } from 'node:crypto'
import { sql, type Kysely, type Transaction } from 'kysely'
import type { Database } from '@gugu/database/schema'
import { CoreError, dataContext } from '@gugu/agent/shared/core-contracts'
import type { PendingInteraction, RunIdentity } from '@gugu/agent/models'
import type { AgentPromptSpec } from '@gugu/agent/interactions/prompt-description'
import { canonicalAgentToolName } from '@gugu/agent/tools/configuration'
import { createConfirmationGate, type ConfirmationBinding, type ConfirmationClaimReference, type ConfirmationIntent } from '@gugu/agent/tools/confirmation'

/** 主运行与子运行共用确认意图和事务内单次消费。目标说明由业务域按当前所有者读取。 */
export function createSqliteConfirmationStore(
  db: Kysely<Database>,
  authorize: (db: Kysely<Database>, identity: RunIdentity, signal: AbortSignal) => Promise<boolean>,
  action: string,
  describe: (tx: Transaction<Database>, identity: RunIdentity, request: PendingInteraction,
    snapshot: { targetsDigest: string; versionsDigest: string }) => Promise<AgentPromptSpec>,
) {
  const purpose = 'action'
  const authorizationEpoch = 'desktop-local-v1'
  const owner = (identity: RunIdentity) => dataContext(identity.ownerId).ownerId.replaceAll('-', '')
  const run = (identity: RunIdentity) => sql`user_id=${owner(identity)} AND session_id=${identity.sessionId} AND run_id=${identity.runId}`
  const matches = (binding: ConfirmationBinding) => sql`${run(binding)}
    AND round_id=${binding.roundId} AND tool_call_id=${binding.toolCallId}
    AND tool_name=${binding.toolName} AND input_digest=${binding.normalizedInputDigest} AND action=${action}`

  const gate = createConfirmationGate({
    now: Date.now,
    async authorize(binding, requestedPurpose, requestedAction, signal) {
      return requestedPurpose === purpose && requestedAction === action && (action === 'call_mcp_tool' ? binding.toolName.startsWith('mcp_') : canonicalAgentToolName(binding.toolName) === canonicalAgentToolName((action === 'remove_mcp_server' || action === 'update_mcp_server' || action === 'add_mcp_server') ? 'manage_mcp_servers' : action))
        && await authorize(db, binding, signal) ? authorizationEpoch : null
    },
    async prepare(binding, snapshot, signal) {
      const intent: ConfirmationIntent = {
        schemaVersion: 2, binding, intentId: randomUUID(), interactionId: randomUUID(), operationId: randomUUID(),
        purpose, action, targetsDigest: snapshot.targetsDigest, versionsDigest: snapshot.versionsDigest,
        authorizationEpoch, expiresAt: Date.now() + 300_000,
      }
      await db.transaction().execute(async tx => {
        if (!await authorize(tx, binding, signal)) throw new CoreError('conflict', '确认权限已失效')
        await sql`INSERT INTO desktop_agent_confirmation_intents
          (user_id,session_id,run_id,interaction_id,intent_id,operation_id,round_id,tool_call_id,tool_name,
           input_digest,action,targets_digest,versions_digest,authorization_epoch,expires_at)
          VALUES (${owner(binding)},${binding.sessionId},${binding.runId},${intent.interactionId},${intent.intentId},
            ${intent.operationId},${binding.roundId},${binding.toolCallId},${binding.toolName},
            ${binding.normalizedInputDigest},${action},${intent.targetsDigest},${intent.versionsDigest},
            ${authorizationEpoch},${intent.expiresAt})`.execute(tx)
      })
      return intent
    },
    async inspect(ref, binding) {
      const { rows: [row] } = await sql<{ targetsDigest: string; versionsDigest: string }>`
        SELECT targets_digest AS "targetsDigest", versions_digest AS "versionsDigest"
        FROM desktop_agent_confirmation_intents WHERE ${matches(binding)} AND intent_id=${ref.intentId}
          AND interaction_id=${ref.interactionId} AND operation_id=${ref.operationId} AND claimed_at IS NULL`.execute(db)
      return row ?? null
    },
    async load(binding, ref) {
      const { rows: [row] } = await sql<{
        intent_id: string; operation_id: string; targets_digest: string; versions_digest: string
        authorization_epoch: string; expires_at: number
      }>`SELECT intent_id, operation_id, targets_digest, versions_digest, authorization_epoch, expires_at
        FROM desktop_agent_confirmation_intents WHERE ${matches(binding)} AND interaction_id=${ref.interactionId}
          AND receipt_id=${ref.receiptId} AND claimed_at IS NULL`.execute(db)
      if (!row) return null
      const emailReply = action === 'send_email' ? (await sql<{ submission: unknown; editable: number }>`
        SELECT json_extract(p.schema_json,'$.resolved_result.email_submission') AS submission,
          json_extract(p.schema_json,'$.context.email_compose.enabled') AS editable
        FROM agent_interaction_bindings b
        JOIN interaction_prompts p ON p.id=b.prompt_id AND p.user_id=b.user_id AND p.session_id=b.session_id
        WHERE b.user_id=${owner(binding)} AND b.session_id=${binding.sessionId} AND b.run_id=${binding.runId}
          AND b.interaction_id=${ref.interactionId} AND b.tool_call_id=${binding.toolCallId} AND p.status='resolved'
      `.execute(db)).rows[0] : null
      if (action === 'send_email' && (!emailReply || emailReply.editable && typeof emailReply.submission !== 'string')) return null
      const emailSubmission = emailReply?.submission
      const shared = { schemaVersion: 2, binding, intentId: row.intent_id, interactionId: ref.interactionId,
        purpose, action, expiresAt: row.expires_at }
      return {
        intent: { ...shared, operationId: row.operation_id, targetsDigest: row.targets_digest,
          versionsDigest: row.versions_digest, authorizationEpoch: row.authorization_epoch },
        ...(typeof emailSubmission === 'string' ? { emailSubmission: JSON.parse(emailSubmission) } : {}),
        receipt: { ...shared, receiptId: ref.receiptId, status: 'approved' },
      }
    },
  }, { purpose, action })

  return {
    gate,
    async claim(tx: Transaction<Database>, ref: ConfirmationClaimReference, signal: AbortSignal) {
      if (ref.purpose !== purpose || ref.action !== action || ref.authorizationEpoch !== authorizationEpoch
        || !await authorize(tx, ref.binding, signal)) return false
      const now = Date.now()
      const { rows } = await sql`UPDATE desktop_agent_confirmation_intents SET claimed_at=${now}
        WHERE ${matches(ref.binding)} AND intent_id=${ref.intentId} AND interaction_id=${ref.interactionId}
          AND operation_id=${ref.operationId} AND receipt_id=${ref.receiptId} AND claimed_at IS NULL
          AND targets_digest=${ref.targetsDigest} AND versions_digest=${ref.versionsDigest}
          AND authorization_epoch=${ref.authorizationEpoch} AND expires_at=${ref.expiresAt} AND expires_at>${now}
        RETURNING intent_id`.execute(tx)
      return rows.length === 1
    },
    async describe(tx: Transaction<Database>, identity: RunIdentity, request: PendingInteraction): Promise<AgentPromptSpec> {
      const { rows: [snapshot] } = await sql<{ targetsDigest: string; versionsDigest: string }>`
        SELECT targets_digest AS "targetsDigest", versions_digest AS "versionsDigest" FROM desktop_agent_confirmation_intents
        WHERE ${run(identity)} AND interaction_id=${request.id} AND action=${action} AND tool_name=${request.toolCall.name}
          AND tool_call_id=${request.toolCall.id} AND expires_at>${Date.now()} AND receipt_id IS NULL`.execute(tx)
      if (!snapshot) throw new CoreError('conflict', '确认意图已失效')
      return describe(tx, identity, request, snapshot)
    },
  }
}

/** 子运行的描述从同一条已准备的确认意图解析，工具入参无法选择确认策略。 */
export async function readDelegatedConfirmationAction<Action extends string>(tx: Transaction<Database>, identity: RunIdentity, request: PendingInteraction) {
  const { rows: [intent] } = await sql<{ action: Action }>`
    SELECT action FROM desktop_agent_confirmation_intents
    WHERE user_id=${dataContext(identity.ownerId).ownerId.replaceAll('-', '')}
      AND session_id=${identity.sessionId} AND run_id=${identity.runId}
      AND interaction_id=${request.id} AND tool_call_id=${request.toolCall.id}
      AND tool_name=${request.toolCall.name} AND receipt_id IS NULL AND expires_at>${Date.now()}
  `.execute(tx)
  if (!intent) throw new CoreError('conflict', '子运行确认意图已失效')
  return intent.action
}
