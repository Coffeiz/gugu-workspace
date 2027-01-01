import { z } from 'zod'
import type { PendingInteraction, RunIdentity } from '../models.js'
import { intentSchema, type ConfirmationIntent, type ConfirmationTargetSnapshot } from '../tools/confirmation.js'

export type ConfirmationTargetId = string | number | bigint

export type ConfirmationContext = Readonly<Record<string, string | number | bigint | boolean | null>>

export type TrustedPromptIntent = {
  kind: 'confirmation'; summary: string; action: string; targets: Readonly<Record<string, readonly ConfirmationTargetId[]>>; context?: ConfirmationContext; emailCompose?: Readonly<Record<string, unknown>>; ttlMinutes: number
  /** 可供事务确认协议恢复的可信意图和领域目标；不来自模型输入。 */
  operation?: { intent: ConfirmationIntent; snapshot: ConfirmationTargetSnapshot }
} | { kind: 'credential'; serverId: string; action: string; configurationVersion?: string }

const text = z.string().min(1)
export const operationSchema = z.object({
  intent: intentSchema,
  snapshot: z.object({ targetsDigest: text, versionsDigest: text,
    targetIds: z.record(z.string().trim().min(1), z.array(z.number().int().safe().positive())).optional(),
    targetRefs: z.record(z.string().trim().min(1), z.array(z.string().regex(/^[A-Za-z0-9._-]{1,128}$/u))).optional(),
  }).strict().refine(({ targetIds, targetRefs }) => !Object.keys(targetRefs ?? {}).some(kind => Object.hasOwn(targetIds ?? {}, kind))
    && [...Object.values(targetIds ?? {}), ...Object.values(targetRefs ?? {})].some(ids => ids.length > 0)),
}).strict()

export function validateOperation(identity: RunIdentity, request: PendingInteraction, intent: TrustedPromptIntent, expiresAt: number): void {
  if (intent.kind !== 'confirmation' || !intent.operation) return
  const parsed = operationSchema.safeParse(intent.operation)
  if (!parsed.success) throw new Error('可信确认意图无效')
  const { intent: operation, snapshot } = parsed.data
  const b = operation.binding
  const targets = { ...snapshot.targetIds, ...snapshot.targetRefs }
  const keys = Object.keys(targets).sort()
  if (b.ownerId !== identity.ownerId || b.sessionId !== identity.sessionId || b.runId !== identity.runId
    || b.toolCallId !== request.toolCall.id || b.toolName !== request.toolCall.name || operation.interactionId !== request.id
    || operation.action !== intent.action || operation.targetsDigest !== snapshot.targetsDigest || operation.versionsDigest !== snapshot.versionsDigest
    || !Number.isFinite(expiresAt) || operation.expiresAt <= Date.now() || operation.expiresAt > expiresAt
    || JSON.stringify(keys) !== JSON.stringify(Object.keys(intent.targets).sort())
    || keys.some(key => JSON.stringify(targets[key]) !== JSON.stringify(intent.targets[key])))
    throw new Error('可信确认意图绑定无效')
}
