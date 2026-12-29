import { revokeSessionApproval } from './approval.js'
import type { Database } from '../data/schema.js'
import { sql, type Kysely } from 'kysely'
import { CoreError, dataContext } from '../contracts/index.js'
import { readAgentSessionContext } from './list.js'
import { createWorkspaceShellTargetReader } from '../workspaces/shell-target.js'

type Backend = 'sqlite' | 'postgres'
type Workspace = { workspace_id: number | string; workspace_name: string }
type Input = {
  request: string
  workspace: string | number
  selfRun?: string
  confirmed?: string
  directories?: readonly { id: string; name: string }[]
}
type Result = {
  session_id: number
  platform: 'gugu'
  previous: Workspace
  current: Workspace
  changed: boolean
  effective_from: 'next_run'
  active_run_affected: false
  replayed?: boolean
}
const personal = { workspace_id: 'personal', workspace_name: '个人文件' }

export async function resolveSessionWorkspace(db: Kysely<Database>, backend: Backend, owner: string,
  value: unknown, directories?: Input['directories']): Promise<Workspace | null> {
  if (value == null || value === 'personal') return personal
  if (backend === 'sqlite') {
    const directory = directories?.find(d => d.id === value)
    return directory ? { workspace_id: directory.id, workspace_name: directory.name } : null
  }
  if (!Number.isSafeInteger(Number(value)) || Number(value) < 1) return null
  const target = await createWorkspaceShellTargetReader(db, backend)(owner, Number(value))
  return target && { workspace_id: target.workspaceId, workspace_name: target.workspaceName }
}

export function desktopBinding(id: string, name: string) {
  return { workspace_id: id, workspace_name: name, kind: 'directory', space: 'workspace',
    project_id: null, directory_id: id, directory_name: name }
}

async function apply(db: Kysely<Database>, backend: Backend, owner: string, id: number, target: Workspace) {
  await revokeSessionApproval(db, id)
  if (backend === 'postgres') {
    const workspace = target.workspace_id === 'personal' ? null : Number(target.workspace_id)
    await sql`UPDATE agent_sessions SET workspace_id=${workspace}, context_epoch=context_epoch+1 WHERE user_id=${owner} AND id=${id}`.execute(db)
  } else {
    const base = sql`CASE WHEN json_type(session_context)='object' THEN session_context ELSE '{}' END`
    const context = target.workspace_id === 'personal'
      ? sql`json_remove(${base},'$.workspace_binding')`
      : sql`json_set(${base},'$.workspace_binding',json(${JSON.stringify(desktopBinding(String(target.workspace_id), target.workspace_name))}))`
    await sql`UPDATE agent_sessions SET session_context=${context}, context_epoch=context_epoch+1
      WHERE user_id=${owner} AND id=${id}`.execute(db)
  }
}

// 在事务回滚后、进入宿主通用错误映射前区分业务拒绝。通信中断等未知结果仍由调用方核对。
export function workspaceChangeRejection(error: unknown) {
  if (error instanceof CoreError) {
    const { code } = error
    if (code === 'busy') return { code, changed: false, error: '目标会话忙碌，未切换工作区。请等待空闲后重新查询设置' }
    if (code === 'conflict') return { code: 'stale_target', changed: false, error: '会话或目录已变化，未切换工作区。请重新查询设置' }
    if (code === 'not_found') return { code, changed: false, error: '会话或工作区不可用，请重新查询' }
  }
  throw error
}

// 计划与提交使用同一份归属和版本检查。调用方在写事务中传入用户确认过的计划。
export async function sessionWorkspaceChange(db: Kysely<Database>, backend: Backend, ownerId: string, id: number, input: Input) {
  const user = dataContext(ownerId).ownerId
  const owner = backend === 'sqlite' ? user.replaceAll('-', '') : user
  const pg = backend === 'postgres'
  // 直接按账号查询，不依赖最近会话列表。只有来自当前运行的内置请求可操作自身 IM 绑定。
  const target = input.selfRun
    ? sql`s.source IS DISTINCT FROM 'subagent'`
    : sql`(s.source IS NULL OR s.source='web') AND s.chat_type IS NULL
      ${pg ? sql`` : sql`AND NOT EXISTS (SELECT 1 FROM desktop_im_sessions d
        WHERE d.owner_id=s.user_id AND d.session_id=s.id)`}`
  const { rows: [row] } = await sql<{ active_run_id: string | null; binding: unknown; title: string | null; waiting: boolean; context_epoch: number }>`
    SELECT active_run_id,title,context_epoch,${pg ? sql`workspace_id` : sql`session_context`} AS binding,
      EXISTS (SELECT 1 FROM agent_run_checkpoints c WHERE c.user_id=s.user_id AND c.session_id=s.id
        AND c.status='waiting') ${pg ? sql`` : sql`OR EXISTS (
          SELECT 1 FROM agent_inbox_deliveries r WHERE r.target_session_id=s.id AND r.dispatch='queued'
        )`} AS waiting
    FROM agent_sessions s WHERE user_id=${owner} AND id=${id} AND ${target}
    ${pg && input.confirmed ? sql`FOR UPDATE` : sql``}`.execute(db)
  if (!row) throw new CoreError('not_found', '会话不存在')
  const { rows: [old] } = await sql<{result: string}>`SELECT result FROM agent_session_workspace_changes
    WHERE session_id=${id} AND request_id=${input.request}`.execute(db)
  if (old) return { result: { ...JSON.parse(old.result) as Result, replayed: true } }
  if (!input.selfRun && (row.waiting || row.active_run_id != null)) throw new CoreError('busy', '目标会话忙碌，未切换工作区')
  if (input.selfRun && row.active_run_id !== input.selfRun) throw new CoreError('conflict', '当前运行已结束')
  if (input.selfRun) {
    const pending = await sql`SELECT 1 FROM agent_session_workspace_changes
      WHERE session_id=${id} AND pending_run=${input.selfRun}`.execute(db)
    if (pending.rows.length) throw new CoreError('conflict', '本轮已安排工作区切换，请等待任务结束')
  }
  const binding = pg ? undefined : readAgentSessionContext(row.binding, 'sqlite').workspace_binding
  const original = pg ? row.binding : binding && typeof binding === 'object' && 'directory_id' in binding ? binding.directory_id : null
  const previous = await resolveSessionWorkspace(db, backend, user, original, input.directories) ?? { workspace_id: String(original), workspace_name: '已失效' }
  const current = await resolveSessionWorkspace(db, backend, user, input.workspace, input.directories)
  if (!current) throw new CoreError('not_found', '工作区不存在或不可用')
  const result: Result = { session_id: id, platform: 'gugu', previous, current,
    changed: previous.workspace_id !== current.workspace_id, effective_from: 'next_run', active_run_affected: false }
  const version = JSON.stringify([row.title, row.context_epoch, previous, current, input.selfRun])
  if (!input.confirmed || !result.changed) return { result, version, title: row.title }
  if (input.confirmed !== version) throw new CoreError('conflict', '会话或目录已变化，请重新确认')
  if (input.selfRun) {
    await sql`UPDATE agent_session_workspace_changes SET pending_run=NULL WHERE session_id=${id} AND pending_run IS NOT NULL`.execute(db)
  } else await apply(db, backend, owner, id, current)
  await sql`INSERT INTO agent_session_workspace_changes(session_id,request_id,pending_run,result)
    VALUES(${id},${input.request},${input.selfRun ?? null},${JSON.stringify(result)})`.execute(db)
  return { result, version, title: row.title }
}

// 在历史和上下文快照提交之后、释放会话之前执行，避免本轮后续工具使用新目录。
export async function finishWorkspaceChange(db: Kysely<Database>, backend: Backend, owner: string, id: number, run: string) {
  const { rows: [row] } = await sql<{ result: string }>`UPDATE agent_session_workspace_changes
    SET pending_run=NULL WHERE session_id=${id} AND pending_run=${run}
    AND EXISTS(SELECT 1 FROM agent_sessions WHERE id=${id} AND user_id=${owner} AND active_run_id=${run})
    RETURNING result`.execute(db)
  if (!row) return
  const { current } = JSON.parse(row.result) as Result
  if (backend === 'postgres' && typeof current.workspace_id === 'number' &&
      !await createWorkspaceShellTargetReader(db, backend)(owner, current.workspace_id)) return
  await apply(db, backend, owner, id, current)
}
