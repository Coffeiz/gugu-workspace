import { sessionShellGrants } from '@gugu/agent/security/shell-policy'
import { createHash, randomUUID } from 'node:crypto'
import { sql, type Kysely } from 'kysely'
import { CoreError, dataContext } from '../contracts/index.js'
import { createKyselyPreferenceDocumentStore } from '../preferences/document-store.js'
import { readPreferenceDocument } from '../preferences/general.js'

type Dialect = 'sqlite' | 'postgres'
export type ApprovalMode = 'auto' | 'confirm'
// 只传递当前仍有效的长期选择。一次确认、临时提权和未知来源均不授予长期自动权限。
export function inheritedSessionApproval(effective?: ApprovalMode | null, persistent?: ApprovalMode | null): ApprovalMode {
  return effective === 'auto' && persistent === 'auto' ? 'auto' : 'confirm'
}

export function isOrdinarySessionQuestion(summary: string) {
  return !sensitiveQuestion.test(summary)
}
const sensitiveQuestion = /批准|授权|同意|权限|支付|购买|付款|转账|发送|外发|删除|执行|覆盖|上传|凭证|敏感|approve|allow|grant|permit|pay|send|delete|execute|upload|overwrite/i

export type SessionApprovalCommand = { action: 'read' } | { action: 'set'; mode: ApprovalMode; version: string }
export type SessionApproval = {
  effective_mode: ApprovalMode
  effective_scope: 'default' | 'session' | 'run' | 'host'
  session_mode: ApprovalMode | null
  default_mode: ApprovalMode
  run_mode: ApprovalMode | null
  version: string
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const ownerKey = (owner: string, dialect: Dialect) => {
  const id = dataContext(owner).ownerId
  return dialect === 'sqlite' ? id.replaceAll('-', '') : id
}

function approvalBinding(owner: string, id: number, row: {
  workspace: string | number | null; epoch: number; security: number; connection?: string | null
}) {
  // 上下文刷新不会改变授权范围。实际切换目录时另外撤销旧绑定，防止切回后复活。
  return hash(['session-v2', owner, id, row.workspace, row.security, row.connection ?? null])
}

type Approval = { mode: ApprovalMode; revision: string; binding: string; run_id: string }

export async function settings(db: Kysely<any>, backend: Dialect, owner: string, id: number, lock = false, delivery?: {source:number; run:string}, direct = false) {
  const workspace = backend === 'sqlite' ? sql`json_extract(s.session_context,'$.workspace_binding.directory_id')` : sql`s.workspace_id`
  const connection = backend === 'sqlite' ? sql`(SELECT im.connection_id FROM desktop_im_sessions im
    WHERE im.owner_id=s.user_id AND im.session_id=s.id)` : sql`NULL`
  // 直接入口由账号或已验证 IM 主人操作，跨会话工具继续沿用更窄的可写范围。
  const directIm = backend === 'sqlite' ? sql`${connection} IS NOT NULL` : sql`s.source IN ('wechat','qq','feishu','telegram')`
  const security = backend === 'postgres' ? sql`(SELECT security_version FROM users WHERE id=s.user_id)` : sql`0`
  const { rows: [row] } = await sql<{ workspace: string | number | null; connection:string|null; chat_type:string|null; epoch: number; security: number; active_run_id: string | null }>
    `SELECT ${workspace} AS workspace,${connection} AS connection,s.chat_type,s.context_epoch AS epoch,${security} AS security,s.active_run_id
    FROM agent_sessions s WHERE s.user_id=${ownerKey(owner, backend)} AND s.id=${id}
      AND ((s.source IS NULL OR s.source='web') AND coalesce(s.chat_type,'c2c')='c2c'
        ${direct ? sql`OR ${directIm}` : sql``})
      ${lock && backend === 'postgres' ? sql`FOR UPDATE` : sql``}`.execute(db)
  if (!row) return null
  // 仅承认本来源实际派发且仍在目标队列中的任务，不能把授权留给下一条消息。
  const run = delivery?.run ?? row.active_run_id
  const queued = !!delivery && run !== row.active_run_id
  if (delivery) {
    const queue = backend === 'sqlite'
      ? sql`r.dispatch='queued'`
      : sql`EXISTS (SELECT 1 FROM agent_run_dispatch d WHERE d.user_id=${ownerKey(owner,backend)}
          AND d.session_id=r.target_session_id AND d.run_id=r.target_run_id AND d.state='queued'
          AND NOT d.cancel_requested AND d.request_expires_at>clock_timestamp() ${lock ? sql`FOR UPDATE` : sql``})`
    const receipt = await sql`SELECT 1 FROM agent_inbox_deliveries r
      JOIN agent_sessions src ON src.id=r.session_id AND src.user_id=${ownerKey(owner,backend)}
      WHERE r.dispatch IN ('queued','started') AND r.session_id=${delivery.source} AND r.target_session_id=${id} AND r.target_run_id=${run}
      ${queued ? sql`AND ${queue}` : sql``}`.execute(db)
    if (!receipt.rows.length) return null
  }
  const binding = approvalBinding(ownerKey(owner,backend), id, row)
  const { rows } = await sql<Approval>`SELECT mode,revision,binding,run_id FROM agent_session_approvals
    WHERE session_id=${id} AND (run_id='' OR run_id=${run}) ORDER BY run_id`.execute(db)
  const legacy = hash([ownerKey(owner,backend),id,row.workspace,row.epoch,row.security,...(row.connection ? [row.connection] : [])])
  const current = rows.filter(r => r.binding === binding || r.binding === legacy)
  // 无法证明旧授权仍有效时，即使账号默认自动，也不能提升该会话。
  const prior = rows.find(r => !r.run_id)
  if (prior && !current.includes(prior)) current.push({ ...prior, mode: 'confirm' })
  return { ...row, binding, queued, version: hash([binding, run, queued, rows]),
    preference: current.find(r => !r.run_id), override: current.find(r => !!r.run_id) }
}

type State = Awaited<ReturnType<typeof settings>>

export function resolveApproval(state: State, automatic: boolean, enabled: boolean, run = state?.active_run_id): SessionApproval {
  const defaultMode = automatic ? 'auto' : 'confirm'
  const session = state?.preference?.mode ?? null
  const temporary = state?.override?.run_id === run ? state?.override?.mode ?? null : null
  return {
    default_mode: defaultMode, session_mode: session, run_mode: temporary,
    effective_mode: enabled ? temporary ?? session ?? defaultMode : 'confirm',
    effective_scope: !enabled ? 'host' : temporary ? 'run' : session ? 'session' : 'default',
    version: hash([state?.version, automatic, enabled]),
  }
}

export async function sessionAutomatic(db: Kysely<any>, backend: Dialect, owner: string, id: number,
  baseline: boolean, run?: string) {
  return resolveApproval(await settings(db, backend, owner, id, false, undefined, true), baseline, true, run ?? null).effective_mode === 'auto'
}

// 会话选择取代临时覆盖。已有确认卡片只能走原交互响应通道。
export async function writeApproval(tx: Kysely<any>, id: number, binding: string, mode: ApprovalMode, run = '') {
  if (!run) await sql`DELETE FROM agent_session_approvals WHERE session_id=${id}`.execute(tx)
  await sql`INSERT INTO agent_session_approvals(session_id,run_id,revision,binding,mode)
    VALUES(${id},${run},${randomUUID()},${binding},${mode})
    ON CONFLICT(session_id,run_id) DO UPDATE SET revision=excluded.revision,binding=excluded.binding,mode=excluded.mode`.execute(tx)
}

export async function revokeSessionApproval(tx: Kysely<any>, id: number) {
  await sql`UPDATE agent_session_approvals SET binding=${hash([randomUUID()])}, mode='confirm', revision=${randomUUID()}
    WHERE session_id=${id}`.execute(tx)
}

// 新建默认值与账号全局策略分离。只记住用户的手动选择，工具创建和临时覆盖均不写入。
async function rememberChoice(tx: Kysely<any>, backend: Dialect, owner: string, mode: ApprovalMode) {
  const patch = backend === 'sqlite'
    ? sql`json_set(user_preferences.data_json,'$.last_session_approval',${mode})`
    : sql`jsonb_set(user_preferences.data_json::jsonb,'{last_session_approval}',to_jsonb(${mode}::text))::text`
  await sql`INSERT INTO user_preferences(user_id,data_json,updated_at)
    VALUES (${ownerKey(owner,backend)},${JSON.stringify({last_session_approval:mode})},CURRENT_TIMESTAMP)
    ON CONFLICT(user_id) DO UPDATE SET data_json=${patch},updated_at=CURRENT_TIMESTAMP`.execute(tx)
}

function draftAutomatic(prefs: Record<string, unknown>) {
  return prefs.last_session_approval === 'auto' ||
    (prefs.last_session_approval !== 'confirm' && prefs.automatic_mode_enabled === true)
}

export async function initializeManualApproval(tx: Kysely<any>, backend: Dialect, owner: string,
  id: number, choice: unknown, enabled: boolean) {
  if (!enabled && choice === undefined) return
  const mode = choice === undefined
    ? draftAutomatic(readPreferenceDocument(await createKyselyPreferenceDocumentStore(tx, backend).read(owner))) ? 'auto' : 'confirm'
    : choice
  await initializeSessionApproval(tx, backend, owner, id, mode, enabled)
  if (choice === 'auto' || choice === 'confirm') await rememberChoice(tx, backend, owner, choice)
}

// 由创建会话的事务调用，首轮执行前完成绑定，禁止通过消息覆盖已有会话。
export async function initializeSessionApproval(tx: Kysely<any>, backend: Dialect, owner: string,
  id: number, mode: unknown, enabled: boolean) {
  if (mode === undefined) return
  if (!enabled || (mode !== 'auto' && mode !== 'confirm'))
    throw new CoreError('invalid_request', '会话权限参数无效')
  const state = await settings(tx, backend, owner, id, true)
  if (!state || state.preference || state.active_run_id) throw new CoreError('conflict', '会话权限已变化')
  await writeApproval(tx, id, state.binding, mode)
}

export function createSessionApprovalCommand(db: Kysely<any>, backend: Dialect, enabled = true, inTransaction = false) {
  return async (owner: string, id: number, input: unknown): Promise<SessionApproval> => {
    const command = input as SessionApprovalCommand
    if (!Number.isSafeInteger(id) || id < 0 || !command || !['read','set'].includes(command.action)
      || (command.action === 'set' && (!id || !['auto','confirm'].includes(command.mode) || typeof command.version !== 'string')))
      throw new CoreError('invalid_request','会话权限参数无效')
    const execute = async (tx: Kysely<any>) => {
      const state = id ? await settings(tx, backend, owner, id, command.action === 'set', undefined, true) : null
      if (id && !state) throw new CoreError('not_found','会话不可用')
      const prefs = readPreferenceDocument(await createKyselyPreferenceDocumentStore(tx, backend).read(owner))
      const automatic = id ? prefs.automatic_mode_enabled === true : draftAutomatic(prefs)
      const current = resolveApproval(state, automatic, enabled)
      if (command.action === 'read') return current
      if (!state || (!enabled && command.mode === 'auto') || command.version !== current.version)
        throw new CoreError('conflict','会话权限已变化，请刷新后重试')
      await writeApproval(tx, id, state.binding, command.mode)
      await rememberChoice(tx, backend, owner, command.mode)
      return resolveApproval(await settings(tx, backend, owner, id, false, undefined, true), automatic, enabled)
    }
    const result = inTransaction ? await execute(db) : await db.transaction().execute(execute)
    if (command.action === 'set') sessionShellGrants[backend].revoke({ownerId:owner,sessionId:String(id)})
    return result
  }
}
