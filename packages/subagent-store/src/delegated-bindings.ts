import { sql, type Kysely } from 'kysely'

/**
 * Web 父运行转入后台等待后已经完成，只有原派单尚未结算时才能继续确认。
 * 三个授权检查使用同一段固定谓词，p 为父检查点，d 为核对过所有者的子派单。
 */
export const postgresDelegatedParentActive = `(p.status IN ('running','waiting') OR (p.status='completed' AND EXISTS (
  SELECT 1 FROM agent_subagent_background_waits w
  WHERE w.owner_id=d.owner_id AND w.parent_session_id=d.parent_session_id
    AND w.child_parent_run_id=d.parent_run_id AND w.child_id=d.child_id AND w.resolution IS NULL)))`

/** 通过真实派单、父子 checkpoint 与交互绑定查询父会话的确认卡。 */
export async function readDelegatedPromptBindings(db: Kysely<any>, backend: 'postgres' | 'sqlite',
  ownerId: string, sessionId: number, route?: { parentRunId: string; promptId: number }) {
  const owner = backend === 'sqlite' ? ownerId.replaceAll('-', '') : ownerId
  const dispatch = backend === 'postgres' ? sql`AND EXISTS (SELECT 1 FROM agent_run_dispatch j
    WHERE j.user_id=p.user_id AND j.session_id=p.session_id AND j.run_id=p.run_id AND NOT j.cancel_requested)` : sql``
  const controls = backend === 'sqlite' ? sql`AND NOT EXISTS (
    SELECT 1 FROM agent_run_controls x WHERE x.user_id=b.user_id AND x.cancel_requested=1
      AND ((x.session_id=b.session_id AND x.run_id=b.run_id) OR (x.session_id=p.session_id AND x.run_id=p.run_id)))` : sql``
  const match = route ? sql`AND p.run_id=${route.parentRunId} AND i.id=${route.promptId}` : sql``
  // 桌面后台子任务可在父 Run 正常结束后申请确认，此时仍须匹配未交付的派单。
  const parentActive = backend === 'sqlite'
    ? sql`p.status IN ('running','waiting','completed')` : sql.raw(postgresDelegatedParentActive)
  const { rows } = await sql<{ prompt_id: number; run_id: string; child_id: string; authorized: boolean | number;
    child_session_id: number; child_run_id: string; interaction_id: string }>`
    SELECT i.id AS prompt_id,p.run_id,substr(d.child_id,1,8) AS child_id,b.session_id AS child_session_id,b.run_id AS child_run_id,b.interaction_id,
      (${parentActive} AND c.status='waiting' AND d.status IN ('queued','running')
        ${controls}
        ${dispatch}) AS authorized
    FROM agent_subagent_deliveries d
    JOIN agent_subagent_executions s USING(child_run_id)
    JOIN agent_interaction_bindings b ON b.session_id=s.child_session_id AND b.run_id=s.child_run_id
    JOIN interaction_prompts i ON i.id=b.prompt_id AND i.user_id=b.user_id AND i.session_id=b.session_id
    JOIN agent_run_checkpoints c ON c.user_id=b.user_id AND c.session_id=b.session_id AND c.run_id=b.run_id
    JOIN agent_run_checkpoints p ON p.user_id=b.user_id AND CAST(p.session_id AS TEXT)=d.parent_session_id AND p.run_id=d.parent_run_id
    WHERE d.owner_id=${ownerId} AND d.parent_session_id=${String(sessionId)} AND b.user_id=${owner}
      AND (i.status<>'active' OR c.status IN ('waiting','failed','completed','cancelled','unknown'))
      ${match}
  `.execute(db)
  return rows
}
