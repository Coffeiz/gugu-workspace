import { createHash } from 'node:crypto'
import { CoreError } from '../contracts/index.js'
import type { Database } from '../data/schema.js'
import type { Kysely } from 'kysely'
import { resolveSessionWorkspace, sessionWorkspaceChange } from './workspace-change.js'
import { sessionSettings } from './model-settings.js'

type Db = Kysely<Database>
type Backend = 'postgres' | 'sqlite'
type Selection = { workspace_id?: string | number; model_id?: string; reasoning_effort?: string }
export interface InitialSessionPorts {
  models(): Promise<{
    defaultId?: string | null
    items: readonly { id: string; provider?: string; model?: string; reasoningEfforts?: readonly string[] }[]
  }>
  directories?(): Promise<readonly { id: string; name: string }[]>
}

export async function planInitialSessionSettings(db: Db, backend: Backend, ownerId: string,
  input: Selection, ports?: InitialSessionPorts) {
  const requested = input.workspace_id ?? 'personal'
  const directories = backend === 'sqlite' && requested !== 'personal' ? await ports?.directories?.() : undefined
  const workspace = await resolveSessionWorkspace(db, backend, ownerId, requested, directories)
  if (!workspace) return { code: 'not_found', error: '工作区不存在或不可用' } as const
  if (input.model_id === undefined && input.reasoning_effort === undefined) return { workspace, directories }
  if (!ports) return { code: 'unsupported', error: '当前宿主不支持创建时选择模型' } as const
  const catalog = await ports.models()
  const candidates = catalog.items.filter(item => item.id === (input.model_id ?? catalog.defaultId))
  if (candidates.length !== 1) {
    const available_models = catalog.items.map(item => ({
      id: item.id,
      name: item.model ?? item.id,
      reasoning_efforts: item.reasoningEfforts ?? [],
    }))
    return {
      code: candidates.length > 1 ? 'ambiguous' : 'not_found',
      error: candidates.length > 1
        ? '指定模型匹配到多个项，请改用唯一的完整 id'
        : '指定模型不可用（未找到匹配的 model_id）',
      default_model_id: catalog.defaultId ?? null,
      available_models,
      usage_hint: '请从 available_models 中选择完整 id 作为 model_id，或省略 model_id 使用默认模型。',
    } as const
  }
  const item = candidates[0]!
  const effort = input.reasoning_effort
  if (effort && effort !== 'default' && !item.reasoningEfforts?.includes(effort))
    return { code: 'unsupported', error: '模型不支持指定推理档位' } as const
  const label = [item.provider, item.model ?? item.id].filter(Boolean).join(' / ')
  return { workspace, directories, model: { id: item.id, label, effort } }
}

type Plan = Exclude<Awaited<ReturnType<typeof planInitialSessionSettings>>, { readonly error: string }>

export async function applyInitialSessionSettings(tx: Db, backend: Backend, ownerId: string, id: number, request: string, plan: Plan) {
  if (plan.workspace.workspace_id !== 'personal') {
    const options = { workspace: plan.workspace.workspace_id, request, directories: plan.directories }
    const current = await sessionWorkspaceChange(tx, backend, ownerId, id, options)
    if (!current.version || current.result.current.workspace_name !== plan.workspace.workspace_name)
      throw new CoreError('conflict', '工作区已变化，请重新确认')
    await sessionWorkspaceChange(tx, backend, ownerId, id, { ...options, confirmed: current.version })
  }
  if (plan.model) await sessionSettings(tx, backend, ownerId, id, { modelId: plan.model.id, effort: plan.model.effort, version: 0 })
}

export function initialCreationStamp(title: unknown, plan: Plan, mode: unknown = 'confirm') {
  return createHash('sha256').update(JSON.stringify([title, plan.workspace, plan.model ?? null, mode])).digest('hex')
}
