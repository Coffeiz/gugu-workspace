import { sql, type Kysely } from 'kysely'
import { CoreError, dataContext } from '../contracts/index.js'

export interface SessionSettingsInput {
  modelId?: string
  effort?: string
  version?: number
  requestId?: string
  importOnly?: boolean
}
export interface SessionSettings {
  modelId: string | null
  version: number
  preferences: Record<string, string>
  changed?: boolean
  replayed?: boolean
}
export function sessionSettings(
  db: Kysely<any>,
  backend: 'postgres' | 'sqlite',
  ownerId: string,
  id: number,
  input: SessionSettingsInput = {},
): Promise<SessionSettings> {
  const user = dataContext(ownerId).ownerId
  const owner = backend === 'sqlite' ? user.replaceAll('-', '') : user
  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    (input.modelId !== undefined && (!input.modelId || input.modelId.length > 256)) ||
    (input.effort !== undefined && (!input.modelId || !/^[a-z0-9_-]{1,40}$/.test(input.effort)))
  )
    throw new CoreError('invalid_request', '会话参数无效')
  async function execute(tx: Kysely<any>) {
    const {
      rows: [row],
    } = await sql<{
      model_id: string | null
      model_config_version: number
    }>`SELECT model_id,model_config_version FROM agent_sessions WHERE id=${id} AND user_id=${owner} ${backend === 'postgres' && input.modelId ? sql`FOR UPDATE` : sql``}`.execute(
      tx,
    )
    if (!row) throw new CoreError('not_found', '会话不存在')
    if (input.requestId) {
      const {
        rows: [old],
      } = await sql<{
        result: string
      }>`SELECT result FROM agent_session_model_receipts WHERE session_id=${id} AND request_id=${input.requestId}`.execute(
        tx,
      )
      if (old) return { ...JSON.parse(old.result), replayed: true } as SessionSettings
    }
    const prefs = await sql<{
      model_id: string
      reasoning_effort: string
    }>`SELECT model_id,reasoning_effort FROM agent_session_model_preferences WHERE session_id=${id}`.execute(tx)
    const preferences = Object.fromEntries(prefs.rows.map((p) => [p.model_id, p.reasoning_effort]))
    const current = { modelId: row.model_id, version: row.model_config_version, preferences }
    if (
      !input.modelId ||
      (input.importOnly && (current.version !== 0 || (current.modelId && current.modelId !== input.modelId)))
    )
      return current
    if (input.version !== undefined && input.version !== current.version)
      throw new CoreError('conflict', '会话设置已更改，请重新读取')
    const model = input.modelId
    const changed =
      current.modelId !== model ||
      (input.effort !== undefined && (preferences[model] ?? 'default') !== input.effort)
    if (changed) {
      const { rows } =
        await sql`UPDATE agent_sessions SET model_id=${model},model_config_version=model_config_version+1 WHERE id=${id} AND user_id=${owner} AND model_config_version=${current.version} RETURNING id`.execute(
          tx,
        )
      if (!rows.length) throw new CoreError('conflict', '会话设置已变化')
      if (input.effort === 'default') {
        delete preferences[model]
        await sql`DELETE FROM agent_session_model_preferences WHERE session_id=${id} AND model_id=${model}`.execute(
          tx,
        )
      } else if (input.effort) {
        preferences[model] = input.effort
        await sql`INSERT INTO agent_session_model_preferences(session_id,model_id,reasoning_effort,updated_at) VALUES(${id},${model},${input.effort},${Date.now()}) ON CONFLICT(session_id,model_id) DO UPDATE SET reasoning_effort=excluded.reasoning_effort,updated_at=excluded.updated_at`.execute(
          tx,
        )
      }
    }
    const result = { modelId: model, version: current.version + Number(changed), preferences, changed }
    if (input.requestId)
      await sql`INSERT INTO agent_session_model_receipts(session_id,request_id,result) VALUES(${id},${input.requestId},${JSON.stringify(result)})`.execute(
        tx,
      )
    return result
  }
  return db.isTransaction ? execute(db) : db.transaction().execute(execute)
}
