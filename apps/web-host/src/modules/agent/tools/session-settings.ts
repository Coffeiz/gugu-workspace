import { createHash } from 'node:crypto'
import type { SessionDirectoryPort } from '@gugu/core/host/tools'
import { createSessionWorkspaceTargetReader } from '@gugu/core/workspaces/shell-target'
import { sessionSettings, sessionWorkspaceChange, workspaceChangeRejection } from '@gugu/core/host/sessions'
import type { SqlDataRuntime } from '@gugu/core/data'
import type { sessionCatalog } from '../../byok/service.js'
import type { createWebAgentToolConfirmation } from './confirm.js'

const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
export function configureSession(
  db: SqlDataRuntime['db'],
  catalog: () => ReturnType<typeof sessionCatalog>,
  confirmation?: ReturnType<typeof createWebAgentToolConfirmation>,
): NonNullable<SessionDirectoryPort['configure']> {
  return async (input, scope, call) => {
    const { identity, signal, roundId } = scope
    const id = input.session_id
    const fail = (error: string) => ({
      kind: 'completed' as const,
      successful: false,
      mutated: false,
      value: { error },
    })
    const key = digest([identity.sessionId, identity.runId, roundId, call.id])
    if (input.workspace_id !== undefined) {
      const options = { workspace: input.workspace_id, request: key,
        selfRun: String(id) === identity.sessionId ? identity.runId : undefined }
      const completed = (value: Awaited<ReturnType<typeof sessionWorkspaceChange>>['result']) => ({
        kind: 'completed' as const, successful: true, mutated: value.changed && !value.replayed, value,
      })
      const rejected = (value: ReturnType<typeof workspaceChangeRejection>) => ({
        kind: 'completed' as const, successful: false, mutated: false, value,
      })
      const plan = await sessionWorkspaceChange(db, 'postgres', identity.ownerId, id, options).catch(workspaceChangeRejection)
      if ('error' in plan) return rejected(plan)
      if (plan.result.replayed || !plan.result.changed) return completed(plan.result)
      if (!confirmation || !plan.version) return fail('需要确认')
      const hash = digest([id, options.workspace])
      const snapshot = {
        targetsDigest: hash, versionsDigest: digest(plan.version), targetRefs: { session_id: [String(id)] },
        displaySummary: `咕咕会话 #${id}「${plan.title ?? ''}」切换工作区 ${plan.result.previous.workspace_name} → ${plan.result.current.workspace_name}，下轮生效。`,
      }
      if (!scope.resolution) {
        const pending = await confirmation.gate.prepare(call, scope, hash, snapshot)
        return pending.ok ? { kind: 'waiting', interaction: pending.value } : fail('需要确认')
      }
      const verified = await confirmation.gate.verify(call, scope, hash, snapshot)
      if (!verified.ok) return fail('确认已失效')
      return db.transaction().execute(async tx => {
        if (!(await confirmation.claim(tx, verified.value, signal))) return fail('确认已失效')
        signal.throwIfAborted()
        return completed((await sessionWorkspaceChange(tx, 'postgres', identity.ownerId, id,
          { ...options, confirmed: plan.version })).result)
      }).catch(error => rejected(workspaceChangeRejection(error)))
    }
    const settings = await sessionSettings(
      db,
      'postgres',
      identity.ownerId,
      id,
      input.action === 'set' ? { requestId: key } : {},
    )
    const done = (result: typeof settings) => ({
      kind: 'completed' as const,
      successful: true,
      mutated: !!result.changed && !result.replayed,
      value: {
        session_id: id,
        platform: 'gugu',
        changed: result.changed === true,
        replayed: result.replayed === true,
        version: result.version,
        current: { model_id: result.modelId, reasoning_effort: result.preferences[result.modelId!] ?? 'default' },
        effective_from: 'next_run',
        active_run_affected: false,
      },
    })
    if (settings.replayed) return done(settings)
    const list = await catalog()
    const modelId = settings.modelId ?? list.defaultId
    const current = list.items.find((item) => item.id === modelId)
    const before = modelId ? (settings.preferences[modelId] ?? 'default') : 'default'
    if (input.action === 'get') {
      const workspace = await createSessionWorkspaceTargetReader(db, 'postgres')(identity.ownerId, id)
      return {
        kind: 'completed',
        successful: true,
        mutated: false,
        value: {
          session_id: id,
          platform: 'gugu',
          version: settings.version,
          workspace_id: workspace?.workspaceId ?? 'personal',
          workspace_name: workspace?.workspaceName ?? '个人文件',
          model: { id: modelId ?? null, reasoning_effort: before, reasoning_efforts: current?.reasoningEfforts ?? [] },
          capabilities: {
            change_workspace: !!confirmation,
            change_model: !!confirmation,
            change_reasoning: !!confirmation && !!current?.reasoningEfforts?.length,
          },
          ...(input.list_models ? {
            available_models: list.items.map((item) => ({
              id: item.id,
              name: item.model,
              reasoning_efforts: item.reasoningEfforts ?? [],
            })),
          } : {}),
        },
      }
    }
    const next = list.items.find((item) => item.id === (input.model_id ?? modelId))
    if (!next) return fail('模型不可用')
    const effort = input.reasoning_effort ?? settings.preferences[next.id] ?? 'default'
    if (effort !== 'default' && !next.reasoningEfforts?.includes(effort)) return fail('不支持该档位')
    if (modelId === next.id && before === effort) return done({ ...settings, changed: false })
    if (!confirmation) return fail('需要确认')
    const hash = digest([id, next.id, next.model, next.provider, effort])
    const snapshot = {
      targetsDigest: hash,
      versionsDigest: digest([settings.version, modelId, before]),
      targetRefs: { session_id: [String(id)] },
      displaySummary:
        '咕咕会话 ' +
        id +
        ' · ' +
        modelId +
        ' / ' +
        before +
        ' → ' +
        next.model +
        ' / ' +
        effort +
        '。下轮生效，可能改变费用和数据接收方。',
    }
    if (!scope.resolution) {
      const pending = await confirmation.gate.prepare(call, scope, hash, snapshot)
      return pending.ok ? { kind: 'waiting', interaction: pending.value } : fail('需要确认')
    }
    const verified = await confirmation.gate.verify(call, scope, hash, snapshot)
    if (!verified.ok) return fail('确认已失效')
    return db.transaction().execute(async (tx) => {
      if (!(await confirmation.claim(tx, verified.value, signal))) return fail('确认已失效')
      signal.throwIfAborted()
      return done(
        await sessionSettings(tx, 'postgres', identity.ownerId, id, {
          modelId: next.id,
          version: settings.version,
          effort,
          requestId: key,
        }),
      )
    })
  }
}
