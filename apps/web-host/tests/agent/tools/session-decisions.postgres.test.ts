import { sessionShellGrants } from '@gugu/core/agent'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool, types } from 'pg'
import { createWebAgentConfirmationAuthorization, createWebAgentToolConfirmation } from '../../../src/modules/agent/tools/confirm.js'
import { createPostgresTrustedIntentStore } from '../../../src/modules/agent/interactions/intents.js'
import { openPostgresKysely } from '@gugu/database/postgres/kysely'
import { createSessionApprovalCommand, createSqlAgentSessionDirectoryReader, sessionAutomatic, withSessionDecisions } from '@gugu/core/host/sessions'
import { compileLogicalMigrations } from '../../../../../packages/database/src/migrations/plan.js'
import { sessionDecisions } from '../../../../../packages/database/src/migrations/0097_session_decisions.js'

const databaseUrl = process.env.GUGU_WEBUI_TEST_DATABASE_URL

for (const mode of ['auto','confirm'] as const) test(`跨会话切换到 ${mode} 校验工作区、并发认领与任务结束后的权限隔离`, {

  skip: !databaseUrl && '需要隔离 PostgreSQL',
}, async () => {
  const schema = `gugu_approval_${randomUUID().replaceAll('-', '')}`
  const admin = new Pool({ connectionString: databaseUrl, max: 1 })
  const pool = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}` })
  const db = openPostgresKysely({ Pool, types }, { url: databaseUrl!, schema })
  const identity = { ownerId: randomUUID(), sessionId: '1', runId: 'approval-run' }
  const foreign = randomUUID()
  const lease = { identity, token: 'approval-lease', fence: 1, mode: 'start' as const, cancelRequested: false,
    input: { userMessageId: 1, locale: null, origin: null, accessVersion: 'a'.repeat(64), v: 2 as const, source: 'web' as const } }
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`)
    await pool.query(`
      CREATE TABLE user_preferences(user_id uuid PRIMARY KEY, data_json text);
      CREATE TABLE users(id uuid PRIMARY KEY, security_version integer DEFAULT 1, is_active boolean DEFAULT true, account_status text);
      CREATE TABLE agent_sessions(id integer PRIMARY KEY, user_id uuid, active_run_id text);
      CREATE TABLE agent_run_dispatch(user_id uuid,session_id integer,run_id text,state text,token text,fence bigint,lease_expires_at timestamptz,
        cancel_requested boolean DEFAULT false,request_expires_at timestamptz DEFAULT CURRENT_TIMESTAMP+interval '5 minutes');
      CREATE TABLE agent_session_send_receipts(session_id int,target_session_id int,target_run_id text);
      CREATE TABLE agent_run_leases(user_id uuid,session_id integer,run_id text,expires_at timestamptz);
      CREATE TABLE agent_interaction_intents(user_id uuid,session_id integer,run_id text,interaction_id text,tool_call_id text,ciphertext text,nonce text,encrypted_data_key text,key_version integer,expires_at timestamptz,PRIMARY KEY(user_id,session_id,run_id,interaction_id));
      CREATE TABLE agent_run_interaction_receipts(user_id uuid,session_id integer,run_id text,receipt text);
      CREATE TABLE agent_interaction_bindings(user_id uuid,session_id integer,run_id text,prompt_id integer,interaction_id text,tool_call_id text);
      CREATE TABLE agent_interaction_resumes(user_id uuid,session_id integer,run_id text,prompt_id integer,interaction_id text,receipt text);
      CREATE TABLE interaction_prompts(id integer,user_id uuid,session_id integer,kind text,status text,expires_at timestamptz,schema_json jsonb);
      CREATE TABLE interaction_actions(prompt_id integer,status text,option_id text,action_type text,context_json jsonb,expires_at timestamptz);
      ALTER TABLE agent_sessions ADD COLUMN source text, ADD COLUMN workspace_id integer, ADD COLUMN context_epoch int DEFAULT 0,
        ADD COLUMN chat_type text, ADD COLUMN model_id text, ADD COLUMN title text, ADD COLUMN summary text, ADD COLUMN updated_at timestamptz;
      CREATE TABLE agent_session_model_preferences(session_id int,model_id text,reasoning_effort text)
    `)
    for (const step of compileLogicalMigrations('postgres',[sessionDecisions])[0]!.statements) await pool.query(step.sql)
    await pool.query('INSERT INTO users(id) VALUES ($1),($2)', [identity.ownerId, foreign])
    await pool.query('INSERT INTO agent_sessions VALUES (1,$1,$2)', [identity.ownerId, identity.runId])
    await pool.query("INSERT INTO agent_run_dispatch VALUES ($1,1,$2,'selected',$3,1,CURRENT_TIMESTAMP+interval '5 minutes')", [identity.ownerId, identity.runId, lease.token])
    await pool.query("INSERT INTO agent_run_leases VALUES ($1,1,$2,CURRENT_TIMESTAMP+interval '5 minutes')", [identity.ownerId, identity.runId])
    await pool.query("INSERT INTO agent_sessions(id,user_id,active_run_id) VALUES (2,$1,'prior')",[identity.ownerId])
    await pool.query("INSERT INTO agent_run_dispatch VALUES ($1,2,'target','queued')",[identity.ownerId])
    await pool.query("INSERT INTO agent_session_send_receipts VALUES (1,2,'target')")
    const authority = createWebAgentConfirmationAuthorization({ pool, lease, async accessVersion() { return lease.input.accessVersion } })
    const confirmation = createWebAgentToolConfirmation({
      pool, lease, action: 'session_set',
      intents: createPostgresTrustedIntentStore(() => 'synthetic-master', 1),
      ...authority,
      async describe(_, snapshot) { return {summary:snapshot.displaySummary!} },
    })
    const automatic = mode === 'confirm'
    const port = withSessionDecisions(createSqlAgentSessionDirectoryReader(db,'postgres'), {
      db,backend:'postgres',enabled:true,automaticEnabled:true,confirm:confirmation,
      async baseline() { return automatic }, async submit() { throw new Error('不应代答') },
    })
    const name = 'session_set'
    const scope = { identity, roundId: '1', signal: new AbortController().signal, resolution: null,
      async execute(): Promise<never> { throw new Error('权限修改不调用执行器') } }
    await pool.query(`INSERT INTO agent_sessions(id,user_id,source,chat_type,updated_at) VALUES
      (3,$1,'qq','group',now()),(4,$2,'qq','group',now())`,[identity.ownerId,foreign])
    const groups = await port.list(identity,{limit:5,source:'qq'},scope.signal)
    assert.equal(groups.length,1)
    assert.equal(groups[0]?.chat_type,'group')
    assert.equal(groups[0]?.capabilities?.send,false)
    assert.equal(groups[0]?.capabilities?.get_settings,true)
    const get = {action:'get',session_id:3} as const
    const query = {id:'group',name,input:get}
    const inspected = await port.configure!(get,scope,query)
    assert.ok(inspected.kind === 'completed' && inspected.successful)
    assert.partialDeepStrictEqual(inspected.value,{source:'qq',chat_type:'group',effective_mode:automatic ? 'auto':'confirm',
      capabilities:{change_approval_mode:false,approval_scopes:[]}})
    const denied = await port.configure!({...get,session_id:4},scope,query)
    assert.ok(denied.kind === 'completed' && !denied.successful)
    const rejected = await port.configure!({action:'set',session_id:3,approval_mode:'auto'},scope,query)
    assert.ok(rejected.kind === 'completed' && !rejected.successful)
    assert.partialDeepStrictEqual(rejected.value,{code:'read_only_session'})
    const input = {session_id:2,action:'set',approval_mode:mode,delivery_id:'target'} as const
    const call = {id:'change',name,input}
    const waiting = await port.configure!(input,scope,call)
    assert.ok(waiting.kind === 'waiting', JSON.stringify(waiting))
    const interaction = waiting.interaction.id
    const syntheticCode = 'test-confirm-code'
    // 模拟用户已提交确认后的投影。加密意图、验证与认领均走生产适配器。
    await pool.query('INSERT INTO agent_interaction_bindings VALUES ($1,1,$2,9,$3,$4)', [identity.ownerId, identity.runId, interaction, call.id])
    await pool.query("INSERT INTO agent_interaction_resumes VALUES ($1,1,$2,9,$3,'web-prompt:9')", [identity.ownerId, identity.runId, interaction])
    await pool.query("INSERT INTO agent_run_interaction_receipts VALUES ($1,1,$2,'web-prompt:9')", [identity.ownerId, identity.runId])
    await pool.query(`INSERT INTO interaction_prompts VALUES
      (9,$1,1,'confirm','resolved',CURRENT_TIMESTAMP+interval '1 minute',$2)`, [identity.ownerId,
      { context: { confirm_code: syntheticCode }, resolved_result: { status: 'confirmed', option_id: 'confirm', confirm: true } }])
    await pool.query(`INSERT INTO interaction_actions VALUES
      (9,'consumed','confirm','confirm',$1,CURRENT_TIMESTAMP+interval '1 minute')`,
      [{ tool_call_id: call.id, tool_name: name, confirm_code: syntheticCode }])
    const resume = { ...scope, resolution: { interactionId: interaction, receiptId: 'web-prompt:9', status: 'confirmed' as const, value: {} } }
    const execute = () => port.configure!(input,resume,call)
    const target = {...identity,sessionId:'2',runId:'target'}
    const grants = sessionShellGrants.postgres
    grants.approve(target,'access')
    const active = () => sessionAutomatic(db,'postgres',identity.ownerId,2,automatic,'target')
    assert.equal(await active(),automatic)
    await pool.query('UPDATE agent_sessions SET workspace_id=5 WHERE id=2')
    const stale = await execute()
    assert.ok(stale.kind === 'completed' && !stale.successful)
    assert.equal(await active(),automatic)
    await pool.query('UPDATE agent_sessions SET workspace_id=NULL WHERE id=2')
    await pool.query("UPDATE agent_run_dispatch SET cancel_requested=true WHERE run_id='target'")
    assert.ok(!(await execute() as {successful:boolean}).successful)
    await pool.query("UPDATE agent_run_dispatch SET cancel_requested=false WHERE run_id='target'")
    assert.equal(grants.active(target),true)
    const results = await Promise.all([execute(),execute()])
    assert.equal(grants.permits(target,'access'),mode !== 'confirm')
    grants.revoke(target)
    assert.equal(results.filter(r => r.kind==='completed' && r.mutated).length,1)
    assert.equal(await active(),automatic)
    await pool.query("UPDATE agent_sessions SET active_run_id='target' WHERE id=2")
    const approval = createSessionApprovalCommand(db, 'postgres')
    const current = await approval(identity.ownerId, 2, { action: 'read' })
    assert.equal(current.effective_scope, 'run')
    assert.equal(current.effective_mode, mode)
    assert.equal(await active(),!automatic)
    assert.equal(await sessionAutomatic(db,'postgres',identity.ownerId,2,automatic,'other'),automatic)
    await pool.query("UPDATE agent_sessions SET active_run_id=NULL WHERE id=2")
    assert.equal(await active(),automatic)
    await pool.query("UPDATE agent_sessions SET active_run_id='next' WHERE id=2")
    assert.equal(await sessionAutomatic(db,'postgres',identity.ownerId,2,automatic,'next'),automatic)
    await assert.rejects(approval(identity.ownerId, 2, { action: 'set', mode, version: current.version }), { code: 'conflict' })
    const next = await approval(identity.ownerId, 2, { action: 'read' })
    const saved = await approval(identity.ownerId, 2, { action: 'set', mode, version: next.version })
    assert.equal(saved.effective_scope, 'session')
    assert.equal(await sessionAutomatic(db, 'postgres', identity.ownerId, 2, automatic, 'next'), mode === 'auto')
    await assert.rejects(approval(foreign, 2, { action: 'read' }), { code: 'not_found' })
  } finally {
    await db.destroy()
    await pool.end()
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    await admin.end()
  }
})
