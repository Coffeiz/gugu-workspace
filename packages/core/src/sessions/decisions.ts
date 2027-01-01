import { batchApprovalMode, confirmBatch } from '@gugu/agent/tools/confirmation'
import { creationBatch, type CreationPlan, publicPendingInteraction } from '@gugu/agent/tools/agents/directory'
import { applyInitialSessionSettings, planInitialSessionSettings, type InitialSessionPorts } from './creation-settings.js'
import { ownsSessionDispatch, sessionDecisionDigest, withdrawQueuedDelivery } from './cancellation.js'
import type { ControlRequest } from '@gugu/agent/tools/agents/directory'
import { createDesktopAgentSession, renameDesktopAgentSession } from './desktop.js'
import {readActivity} from './activity.js'
import { sessionShellGrants } from '@gugu/agent/security/shell-policy'
import type { SessionDirectoryEntry } from '@gugu/agent/tools/sessions/directory'
import { readQuestionBatch, validateQuestionAnswers, QUESTION_BATCH_SUBMIT } from '@gugu/agent/interactions/question-batch'
import { settings, resolveApproval, writeApproval, initializeSessionApproval, inheritedSessionApproval, isOrdinarySessionQuestion } from './approval.js'
import { createHash } from 'node:crypto'
import { sql, type Kysely } from 'kysely'
import type { RunIdentity, ToolResult } from '@gugu/agent/models'
import type { SessionDirectoryPort, SessionInteractionInput } from '@gugu/agent/tools/sessions/directory'
import type { Database } from '../data/schema.js'
import type { createSqliteToolConfirmation } from '../runtime/interaction-sqlite-confirmation.js'
import { dataContext } from '../contracts/index.js'
import { sessionSettings } from './model-settings.js'
import { createSqlAgentInteractionHistory } from './interaction-history.js'

type Db = Kysely<Database>
type Dialect = 'sqlite' | 'postgres'
type Gate = Pick<ReturnType<typeof createSqliteToolConfirmation>, 'gate' | 'claim'>
type Data = Record<string, unknown>
type Interaction = NonNullable<SessionDirectoryPort['interact']>
type Configuration = NonNullable<SessionDirectoryPort['configure']>
type Input = Parameters<Interaction>[0] | Parameters<Configuration>[0]
type Reply = { token: string; selectedOptionIds?: string[]; customAnswer?: string } | { text: string }
type Options = {
  db: Db
  backend: Dialect
  secret?: string
  enabled: boolean
  authorizeOwner?(identity: RunIdentity, signal: AbortSignal): Promise<boolean>
  groupChat?: boolean
  cancelRun?(identity:RunIdentity, revision:string, signal:AbortSignal, status:string):Promise<boolean>
  initialSettings?: InitialSessionPorts
  firstSend?:import('@gugu/agent/tools/sessions/directory').SessionSendGatePort
  automaticEnabled: boolean
  authorizeCreate?(identity: RunIdentity, signal: AbortSignal): Promise<boolean>
  automaticSessionWrite?(tx: import('kysely').Transaction<Database>, identity: RunIdentity, signal: AbortSignal): Promise<boolean>
  desktopSettings?(tx: Db, identity: RunIdentity, signal: AbortSignal): Promise<boolean>
  baseline(owner: string): Promise<boolean>
  confirm?: Gate
  respond?: Gate
  summaries?: Map<string, string>
  submit(owner: string, session: number, run: string, prompt: number, event: string, reply: Reply): Promise<void>
  external?(name: string, input: Data, key: string, identity: RunIdentity, signal: AbortSignal): Promise<Data>
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const ownerKey = (owner: string, dialect: Dialect) => {
  const id = dataContext(owner).ownerId
  return dialect === 'sqlite' ? id.replaceAll('-', '') : id
}
const done = (value: Data): ToolResult => ({ kind: 'completed', successful: !value.error,
  mutated: !!value.changed && !value.replayed, value })
const unavailable = { error: '请在目标会话处理此请求', code: 'unsupported' }
const stale = { error: '请求已变化、已处理或已失效', status: 'expired', next_action: '用 agent_read 的 view=interaction 读取当前请求，勿重发旧答案。' }
async function activePrompt(options: Options, identity: RunIdentity, input: SessionInteractionInput) {
  const { db, backend } = options
  const owner = ownerKey(identity.ownerId, backend)
  const { rows } = await sql<{ prompt_id: number; run_id: string; interaction_id: string }>
    `SELECT b.prompt_id,b.run_id,b.interaction_id FROM agent_interaction_bindings b
    JOIN interaction_prompts p ON p.id=b.prompt_id AND p.user_id=b.user_id AND p.session_id=b.session_id
    JOIN agent_run_checkpoints c ON c.user_id=b.user_id AND c.session_id=b.session_id AND c.run_id=b.run_id
    WHERE b.user_id=${owner} AND b.session_id=${input.session_id} AND p.status='active' AND c.status='waiting'
    ${input.run_id ? sql`AND b.run_id=${input.run_id}` : sql``}
    ${input.delivery_id ? sql`AND b.run_id=${input.delivery_id} AND EXISTS (
      SELECT 1 FROM agent_inbox_deliveries r WHERE r.dispatch IN ('queued','started') AND r.session_id=${Number(identity.sessionId)}
      AND r.target_session_id=b.session_id AND r.target_run_id=b.run_id)` : sql``}`.execute(db)
  const ids = rows.map(row => ({ ...row, id: hash(['numbered',owner,identity.sessionId,input.session_id,row.run_id,row.interaction_id,row.prompt_id]) }))
  const row = input.interaction_id ? ids.find(r => r.id === input.interaction_id) : ids.length === 1 ? ids[0] : undefined
  if (!row) return { result: input.interaction_id ? stale : ids.length ? { status: 'waiting', interactions: ids.map(r => ({ interaction_id: r.id })) } : { status: 'none' } }
  const [prompt] = await createSqlAgentInteractionHistory(db, backend, undefined, options.secret)(
    identity.ownerId, input.session_id, { restoreActive: true, includeToolName: true, promptId: row.prompt_id })
  if (!prompt || prompt.resolved) return { result: stale }
  const permission = prompt.kind === 'confirm'
  const kind = permission ? 'permission' : prompt.kind === 'form' ? 'credential' :
    prompt.selection_mode === 'multiple' ? 'multi_choice' : prompt.options.some(o => o.id !== '__custom_reply__') ? 'choice' : 'text'
  const restricted = !prompt.tool_name || ['agent_set','session_interact','agent_respond','send_email'].includes(prompt.tool_name)
    || (!permission && prompt.tool_name !== 'ask_user')
  if(input.revision!==undefined && input.revision!==row.id)return {result:stale}
  const meta = { status: 'waiting', revision:row.id, interaction_id: row.id, kind, expires_at: prompt.expires_at, requires_owner: true }
  if (kind === 'credential' || restricted || prompt.email_compose || prompt.secret_fields.length ||
      !['choice','question','confirm'].includes(prompt.kind) || prompt.body.length > 600 ||
      /password|credential|token|secret|口令|验证码|密码|密钥|凭据|api[_ -]?key/i.test(JSON.stringify([prompt.title,prompt.body,prompt.options.map(o => [o.id,o.label]),prompt.questions])))
    return { result: input.action === 'get' ? { ...meta, can_respond: false,
      ...(prompt.tool_name === 'agent_set' && { purpose: 'approval_change' }) } : unavailable }
  const invalid = { result: { error: '答案与本题不符，请原样使用当前选项编号', code: 'invalid_answer',
    next_action: '用 agent_read 的 view=interaction 核对题型，按 response_format 作答。' } }
  const numbered = (options: {id:string;label:string}[]) => options.map(({label},i) => ({id:String(i+1),label}))
  const ordinary = !permission && prompt.tool_name === 'ask_user' &&
    isOrdinarySessionQuestion(JSON.stringify([prompt.title, prompt.body, prompt.options.map(o => o.label), prompt.questions]))
  if (input.answers && !prompt.questions) return {result:{...invalid.result,error:'当前为单题，请按题型用 option_ids 或 text，不传 answers。'}}
  if (prompt.questions) {
    const questions = readQuestionBatch({questions:prompt.questions})
    const option = prompt.options.find(o => o.id === QUESTION_BATCH_SUBMIT)
    if (!questions || !option || permission || prompt.options.some(o => /^__question_\d+_\d+__$/.test(o.id))) return {result:unavailable}
    const publicQuestions = questions.map(q => ({...q,options:numbered(q.options ?? [])}))
    if (input.action === 'get') return {result:{...meta,kind:'questions',questions:publicQuestions,
      format:'response.answers 每题提供 question_id 和 option_ids 或 text'}}
    if (!input.answers || input.answers.some((a,i) => a.question_id !== questions[i]?.id)) return invalid
    const selectedAnswers = validateQuestionAnswers(publicQuestions,input.answers)
    if (!selectedAnswers) return invalid
    const answers = selectedAnswers.map((a,i) => a.option_ids ? {
      ...a, option_ids:a.option_ids.map(id => questions[i]!.options![Number(id)-1]!.id),
    } : a)
    const lines = questions.map((q,i) => {
      const a = answers[i]!
      const value = a.text ?? a.option_ids?.map(id => q.options?.find(o => o.id === id)?.label).join('、')
      return [q.title,q.body,'答复【' + value + '】'].filter(Boolean).join(' · ')
    })
    const summary = [`会话 #${identity.sessionId} → 咕咕 #${input.session_id} · ${prompt.title}`,...lines].join('\n')
    return {ordinary: ordinary && isOrdinarySessionQuestion(lines.join('\n')),summary,version:hash([row.id,questions,answers,prompt.expires_at]),async commit(event:string) {
      await options.submit(identity.ownerId,input.session_id,row.run_id,row.prompt_id,event,
        {token:option.token,customAnswer:JSON.stringify(answers)})
      return {status:'submitted',interaction_id:row.id,session_id:input.session_id,changed:true,resumed:false}
    }}
  }
  const choices = prompt.options.filter(o => o.id !== '__custom_reply__').map(({id,label}) => ({id,label}))
  // 确认模式下普通单选可接受原始主人消息逐字指定的答复。工具调用、引用、其他 Agent 投递都不能提供委托。
  const canRelay = kind === 'choice' && prompt.tool_name === 'ask_user' &&
    ordinary &&
    new Set(choices.map(o => o.label)).size === choices.length && choices.every(o => !/[\r\n]/.test(o.label))
  const prefix = `代答 #${input.session_id} ${row.prompt_id} `
  if (input.action === 'get') return { result: { ...meta, ...(canRelay && {delegation_format:prefix + '选项原文'}), summary: prompt.body, title: prompt.title,
    options: numbered(choices), allow_custom_answer: prompt.allow_text_input } }
  if (input.decision && !permission) return invalid
  const decisionId = input.decision === 'allow_once' ? 'confirm' : 'cancel'
  if (permission && !input.decision) return invalid
  const choiceIds = input.option_ids ?? (input.option_id ? [input.option_id] : [])
  const visible = numbered(choices)
  if (choiceIds.some(id => !visible.some(o => o.id === id))) return invalid
  const selected = input.decision ? [decisionId] : choiceIds.map(id => choices[Number(id)-1]!.id)
  const multiple = kind === 'multi_choice'
  if (!multiple && selected.length > 1)
    return { result: { ...invalid.result, error: '当前请求为单选，option_ids 只能提交一个选项。仅 multi_choice 支持多选' } }
  if (selected.some(id => !choices.some(choice => choice.id === id)) ||
      (selected.length && multiple && !input.option_ids) ||
      (input.answer && (!prompt.allow_text_input || permission || input.answer.length > 240))) return invalid
  const option = prompt.options.find(o => o.id === (input.answer ? '__custom_reply__' : selected[0]))
  if (!option && !(input.answer && prompt.custom_input_active)) return invalid
  const answer = input.answer ?? selected.map(id => choices.find(o => o.id === id)!.label).join('、')
  const summary = `会话 #${identity.sessionId} → 咕咕 #${input.session_id}\n目标请求：${prompt.title} · ${prompt.body}\n本次答复【${answer}】`
  if (summary.length > 950) return { result: unavailable }
  return { ordinary: ordinary && isOrdinarySessionQuestion(answer), summary, version: hash([row.id, summary, choices, prompt.expires_at]),
    relay: canRelay && input.option_id && !prompt.custom_input_active ? prefix + answer : null,
    async commit(event: string) {
      const submit = (reply: Reply) => options.submit(identity.ownerId, input.session_id, row.run_id, row.prompt_id, event, reply)
      if (input.answer && kind !== 'multi_choice') {
        if (!prompt.custom_input_active) await submit({ token: option!.token })
        await options.submit(identity.ownerId, input.session_id, row.run_id, row.prompt_id, event + '-text', { text: input.answer })
      } else await submit({ token: option!.token, selectedOptionIds: multiple && selected.length ? selected : undefined, customAnswer: input.answer })
      return { status: 'submitted', session_id: input.session_id, interaction_id: row.id, changed: true, resumed: false }
    } }
}

function directoryAccess(entry: SessionDirectoryEntry, current: boolean, options: Options, bound = true) {
  const external = entry.session_id > 2147483647
  const writable = options.enabled && bound
  const change = writable && !!options.confirm && (!external || entry.capabilities?.change_approval_mode === true)
  const canRename = writable && !!options.confirm && (external ? entry.capabilities?.rename !== false : (entry.source === null || entry.source === 'web'))
  return {
    read: true, send: !current && writable,
    get_settings: writable,
    rename: canRename,
    change_approval_mode: change,
    approval_scopes: change ? (external ? ['session'] : ['run','session']) : [],
    ...(current && writable && { restriction_reason: '当前会话不能向自身发送消息' }),
    ...(!bound ? {restriction_reason:'会话绑定已变化，请重新核对连接'} : {}),
  }
}

function permissionState(options: Options, identity: RunIdentity, id: number, automatic: boolean,
  state: Awaited<ReturnType<typeof settings>>) {
  const { default_mode, session_mode, run_mode, effective_mode, effective_scope } =
    resolveApproval(state, automatic, options.automaticEnabled)
  return {
    default_mode, session_mode, run_mode, effective_mode, effective_scope,
    shell_grants: {host:sessionShellGrants[options.backend].active({ownerId:identity.ownerId, sessionId:String(id)}), isolated:false},
    baseline: session_mode ?? default_mode, approval_mode: effective_mode, approval_scope: run_mode ? 'run' : 'session', temporary: !!run_mode,
  }
}

/** 只有此处可以把经一次性认领的决定提交给目标。模型无法传递 expected 或收据。 */
export function withSessionDecisions(base: SessionDirectoryPort, options: Options): SessionDirectoryPort {
  const { db, backend } = options
  function allowed(identity: {ownerId:string;sessionId?:string;runId?:string}, signal: AbortSignal) {
    if (!options.authorizeOwner) return !options.groupChat
    if (!identity.sessionId || !identity.runId) return false
    return options.authorizeOwner({ownerId:identity.ownerId, sessionId:identity.sessionId, runId:identity.runId},signal)
  }
  async function perform(input: Input, scope: Parameters<Interaction>[1], call: Parameters<Interaction>[2], approval: boolean, control?: ControlRequest): Promise<ToolResult> {
    const { identity, signal } = scope
    const id = input.session_id
    const source = Number(identity.sessionId)
    const external = id > 2147483647
    const renaming = !control && approval && input.action === 'rename'
    const changeSettings = !control && approval && input.action === 'set' && !('approval_mode' in input && input.approval_mode)
    if (changeSettings && (!options.external || !options.desktopSettings)) return done(unavailable)
    const creating = control?.action === 'create'
    if (creating && options.authorizeCreate && !await options.authorizeCreate(identity, signal)) return done(unavailable)
    if (!await allowed(identity, signal)) return done(unavailable)
    if ((!options.enabled && !(creating && options.authorizeCreate)) || !Number.isSafeInteger(source) || source <= 0 || (external && !options.external) ||
        (!approval && source === id) || (control?.action!=='create' && !await base.target?.(identity, id, signal))) return done(unavailable)
    const intent = sessionDecisionDigest(approval, control ?? input)
    const key = hash([identity.ownerId,source,identity.runId,scope.roundId,call.id])
    const owner = ownerKey(identity.ownerId, backend)
    const { rows: [prior] } = await sql<{ intent: string; result: string }>`SELECT d.intent,d.result
      FROM agent_session_decisions d JOIN agent_sessions s ON s.id=d.session_id
      WHERE s.user_id=${owner} AND s.id=${source} AND d.request_id=${key}`.execute(db)
    if (prior) {
      if (prior.intent !== intent) return done(stale)
      const replay = JSON.parse(prior.result)
      delete replay.pending_interaction
      return done({ ...replay, replayed: true })
    }
    if(!external && approval && !control && 'revision' in input && input.revision!==undefined){
      const current=await settings(db,backend,identity.ownerId,id,false,undefined,true)
      if(!current)return done(stale)
      const config=await sessionSettings(db,backend,identity.ownerId,id)
      if(input.revision!==hash([current.version,config.version]))return done(stale)
    }
    let version: string, summary: string
    let relay: string | null = null
    let ordinary = false
    let ownCancellation: ((client: Db) => Promise<boolean>) | undefined
    let withdrawing = false
    let apply: ((tx: Db) => Promise<Data>) | undefined
    let forward: (() => Promise<Data>) | undefined
    if (control?.action === 'create') {
      // 临时批准只对来源任务有效，不能转成目标的持久权限。
      const state = await settings(db, backend, identity.ownerId, source, false, undefined, true)
      const baseline = state && options.automaticEnabled ? await options.baseline(identity.ownerId) : false
      const policy = resolveApproval(state, baseline, options.automaticEnabled, identity.runId)
      const inherited = inheritedSessionApproval(policy.effective_mode, policy.session_mode ?? policy.default_mode)
      const modeLabel = inherited === 'auto' ? '自动批准' : '请求确认'
      const batch = 'items' in control
      const requests = batch ? control.items : [control]
      const plans: CreationPlan[] = []
      for (const [index, item] of requests.entries()) {
        const itemKey = batch ? hash([key,index]) : key
        const toolCallId = batch ? hash([call.id,index]) : call.id
        if (item.driver !== 'gugu') {
          if (!options.external) return done(unavailable)
          const invoke = (expected?: string) => options.external!('session_control',
            { ...item, action:'create', inheritedApproval: inherited, ...(expected && { expected }) }, itemKey, identity, signal)
          const plan = await invoke()
          if (typeof plan.version !== 'string' || typeof plan.summary !== 'string') return done(plan)
          const expected = plan.version
          plans.push({ summary:plan.summary, version:expected, commit:() => invoke(expected) })
          continue
        }
        if (item.task && !options.firstSend) return done(unavailable)
        const initial = await planInitialSessionSettings(db, backend, identity.ownerId, item, options.initialSettings)
        if ('error' in initial) return done(initial)
        signal.throwIfAborted()
        const title = item.title ?? '新会话'
        const create = async (tx: Db) => {
          let created:number
          if(backend==='sqlite')created=(await createDesktopAgentSession(tx as import('kysely').Transaction<Database>,identity.ownerId,title,undefined,undefined,!!item.title)).id
          else{
            const {rows}=await sql<{id:number}>`INSERT INTO agent_sessions(user_id,title,title_locked,summary,source,context_epoch,
              baseline_message_seq,last_message_seq,execution_state,pending_message_count,created_at,updated_at)
              VALUES(${owner},${title},${!!item.title},'','web',1,0,0,'idle',0,clock_timestamp(),clock_timestamp()) RETURNING id`.execute(tx)
            created=Number(rows[0]!.id)
          }
          await applyInitialSessionSettings(tx, backend, identity.ownerId, created, itemKey, initial)
          await initializeSessionApproval(tx, backend, identity.ownerId, created, inherited, true)
          return {
            changed:true,created:true,session_id:created,agent:{target:'session:'+created,driver:'gugu',type: 'session'},
            ...(item.task ? {dispatch_error:{code:'outcome_unknown',message:'已建会话，请核对首发结果'}} : {}),
          }
        }
        if (!batch) apply = create
        plans.push({
          summary: '新建咕咕会话「'+title+'」 · '+initial.workspace.workspace_name+' · '+(initial.model?.label ?? '默认模型')+
            (initial.model?.effort ? ' / '+initial.model.effort : '')+' · '+modeLabel+(item.task?'，立即发送任务并产生模型费用':'，不启动任务'),
          version: hash([intent, initial.workspace, initial.model ?? null, inherited]),
          async commit() {
            const result = await db.transaction().execute(create)
            return item.task ? dispatch(result, item.task, toolCallId) : result
          },
        })
      }
      if (batch) {
        const group = creationBatch(plans)
        summary = group.summary
        version = hash(plans.map(plan => plan.version))
        forward = () => group.commit(() => signal.throwIfAborted(), async receipt => {
          await sql`UPDATE agent_session_decisions SET result=${JSON.stringify(receipt)}
            WHERE session_id=${source} AND request_id=${key} AND intent=${intent}`.execute(db)
        })
      } else {
        const plan = plans[0]!
        summary = plan.summary
        version = plan.version
        if (!apply) forward = plan.commit
      }
      if (options.groupChat) {
        // 群内只公开规模与费用影响，完整参数仍绑定在审批摘要中。
        summary = ['创建 ' + requests.length + ' 个会话（'+modeLabel+'）',
          ...requests.map((item, index) => (index + 1) + '. ' + item.driver +
            (item.task ? '，立即发送任务并产生模型费用' : '，不启动任务'))].join('\n')
      }
    }else if(control?.action==='cancel'&&!external){
      if(!options.cancelRun||source===id)return done(unavailable)
      const entry=await base.lookup?.(identity.ownerId,id,signal)
      if(!entry)return done(unavailable)
      const snapshot=await readActivity(db,backend,owner,id,entry.execution_phase,control.run_id)
      if(snapshot.run_id!==control.run_id)return done(stale)
      if(['failed','completed','cancelled'].includes(snapshot.status))return done({state:'already_terminal',status:snapshot.status,run_id:control.run_id,changed:false})
      if((control.revision!==undefined&&snapshot.revision!==control.revision)||snapshot.stale||snapshot.status==='stopping')return done(stale)
      version=hash([control.run_id,snapshot.revision])
      withdrawing = snapshot.status === 'queued'
      ownCancellation = client => ownsSessionDispatch(client, backend, owner, source, id, control.run_id, withdrawing)
      if(withdrawing){
        summary='撤回咕咕会话 #'+id+' 的排队投递 '+control.run_id+'，其他任务不受影响'
        apply=async tx=>{
          if (!await withdrawQueuedDelivery(tx, backend, owner, id, control.run_id)) return stale
          return {changed:true,state:'removed',status:'cancelled',run_id:null,delivery_id:control.run_id}
        }
      }else{
        const current=await readActivity(db,backend,owner,id,entry.execution_phase)
        if(current.run_id!==control.run_id||current.revision!==snapshot.revision)return done(stale)
        summary='停止咕咕会话 #'+id+' 的运行 '+control.run_id+'，已产生的操作无法回滚'
        forward=async()=>await options.cancelRun!({...identity,sessionId:String(id),runId:control.run_id},snapshot.revision,signal,snapshot.status)
          ?{changed:true,state:'requested',status:'stopping',run_id:control.run_id}:stale
      }
    }else if(renaming){
      const title = 'title' in input && typeof input.title === 'string' ? input.title.trim() : ''
      if (!title || Array.from(title).length > 200) return done({ error: '标题长度须为 1–200 字符', code: 'invalid_title' })
      if (external) {
        if (!options.external) return done(unavailable)
        const invoke = (expected?: string) => options.external!('agent_set',
          { action: 'rename', session_id: id, title, ...(expected && { expected }) }, key, identity, signal)
        const result = await invoke()
        if (typeof result.version !== 'string' || typeof result.summary !== 'string') return done(result)
        version = result.version
        summary = result.summary
        forward = () => invoke(version)
      } else {
        const entry = await base.lookup?.(identity.ownerId, id, signal)
        if (!entry) return done(unavailable)
        if (entry.source !== null && entry.source !== 'web')
          return done({ error: 'IM 来源的会话不支持改名', code: 'unsupported' })
        if (backend !== 'sqlite') return done(unavailable)
        version = hash([id, entry.title, entry.updated_at, title])
        summary = `将会话 #${id}「${entry.title}」重命名为「${title}」（仅咕咕侧标题）。`
        apply = async tx => {
          try {
            const renamed = await renameDesktopAgentSession(tx as import('kysely').Transaction<Database>, identity.ownerId, id, title)
            return { session_id: id, title: renamed.title, title_sync: 'local', changed: true }
          } catch {
            return { error: '会话不存在或不允许改名', code: 'unsupported' }
          }
        }
      }
    }else if(control||external||changeSettings){
      if(control&&!options.external)return done(unavailable)
      const invoke = (expected?: string) => options.external!(control?'session_control':changeSettings ? 'agent_set' : approval ? 'session_approval' : 'session_interact',
        { ...(control??input), ...(expected && { expected }) }, key, identity, signal)
      const result = await invoke()
      if (scope.resolution && control?.action === 'cancel' && result.state === 'already_terminal') return done(stale)
      if (input.action === 'get' || typeof result.version !== 'string' || typeof result.summary !== 'string') return done(result)
      if (control?.action === 'cancel') {
        // 原生端把归属及共享状态绑定到版本，提交时再次校验。
        withdrawing = result.withdrawal === true
        ordinary = result.ownDispatch === true
      } else ordinary = !approval && result.ordinary === true
      version = result.version
      summary = result.summary
      forward = () => invoke(version)
    } else if (approval && 'approval_mode' in input && input.approval_mode) {
      const delivery = input.delivery_id ? {source,run:input.delivery_id} : undefined
      const state = await settings(db,backend,identity.ownerId,id,false,delivery,true)
      if (!state) return done(unavailable)
      const mode = input.approval_mode
      if (mode === 'auto' && !options.automaticEnabled) return done({ error: '宿主未开放自动模式' })
      const kind = input.approval_scope ?? 'run'
      const run = kind === 'session' ? '' : delivery?.run ?? state.active_run_id
      if (run === null || (kind === 'run' && !run)) return done({ error: '需要唯一的活动任务', code: 'ambiguous' })
      const baseline = await options.baseline(identity.ownerId)
      const existing = run ? state.override : state.preference
      const previous = existing?.mode ?? state.preference?.mode ?? (baseline ? 'auto' : 'confirm')
      if (existing?.mode === mode && (run || !state.override)) return done({ changed: false, current: mode, scope: kind })
      version = hash([state.version,baseline])
      summary = `会话 #${source} → 咕咕 #${id} · 工作区 ${state.workspace ?? '个人文件'}\n权限 ${previous} → ${mode}（${run ? (state.queued ? '仅排队任务，启动时生效 ' : '仅当前任务 ') + run : '持续用于此会话，清除临时覆盖'}）。确认后对后续操作生效，自动模式可自动批准允许的工具，例如执行命令或修改文件。可再次设置为确认模式。已弹出的请求仍须单独处理。`
      apply = async tx => {
        const fresh = await settings(tx, backend, identity.ownerId, id, true, delivery, true)
        if (!fresh || fresh.version !== state.version) return stale
        await writeApproval(tx, id, fresh.binding, mode, run)
        return { status: 'applied', previous, current: mode, scope: kind, changed: true,
          effective_from: state.queued ? 'on_start' : 'subsequent_operations', pending_operation_approved: false, ...(run && { delivery_id: run }) }
      }
    } else {
      const plan = await activePrompt(options,identity,input as SessionInteractionInput)
      if (plan.result) return done(plan.result)
      ordinary = plan.ordinary === true
      version = plan.version
      summary = plan.summary
      if ('relay' in plan && typeof plan.relay === 'string') relay = plan.relay
      forward = () => plan.commit(key)
    }
    // 群内只展示操作范围，审批仍绑定完整参数及版本。
    if (options.groupChat && !creating) {
      summary = `会话 #${source} → #${id} · ${withdrawing ? '撤回指定排队消息' : control ? '停止指定任务' : renaming ? '重命名会话' : changeSettings ? '变更会话设置' :
        approval && 'approval_mode' in input ? '修改权限为 ' + input.approval_mode : '提交待答请求'}。请核对目标后确认。`
    }
    const gate = approval ? options.confirm : options.respond
    if (summary.length > 1000 && !creating) return done(unavailable)
    const snapshot = { targetsDigest: intent, versionsDigest: hash(version), displaySummary: summary,
      targetRefs: {session_id: [String(id)]} }
    const authorizedRelay = async (client:Db) => {
      if (!relay || approval || scope.resolution) return false
      const anchor = backend === 'sqlite'
        ? sql`JOIN agent_run_admissions a ON a.session_id=s.id AND a.user_id=s.user_id AND a.run_id=${identity.runId}
              JOIN agent_messages m ON m.id=a.user_message_id AND m.session_id=s.id`
        : sql`JOIN agent_messages m ON m.session_id=s.id AND m.run_id=${identity.runId}`
      const {rows} = await sql`SELECT 1 FROM agent_sessions s ${anchor}
        WHERE s.id=${source} AND s.user_id=${owner} AND s.active_run_id=${identity.runId}
          AND coalesce(s.chat_type,'c2c')='c2c' AND m.role='user' AND m.origin IS NULL AND m.content=${relay}`.execute(client)
      return rows.length === 1
    }
    // 创建、自派任务取消、普通问答与普通设置可沿用发起方的自动模式，修改权限本身始终需要主人确认。
    const checkAutomatic = creating || ordinary || ownCancellation ? options.automaticSessionWrite : changeSettings ? options.desktopSettings : undefined
    const automatic = async (client: import('kysely').Transaction<Database>) => !scope.resolution && options.automaticEnabled &&
      !!checkAutomatic && await checkAutomatic(client, identity, signal) && (!ownCancellation || await ownCancellation(client))
    const auto = await batchApprovalMode(scope, [checkAutomatic ? 'session' : 'always'],
      () => db.transaction().execute(automatic)) === 'execute'
    if (!auto && (!gate || summary.length > 1000)) return done(unavailable)
    const delegated = await authorizedRelay(db)
    const verified = delegated || auto ? null : await confirmBatch(gate!.gate, call, scope, intent, snapshot)
    if (verified?.kind === 'waiting') {
      options.summaries?.set(intent + snapshot.versionsDigest, summary)
      return verified
    }
    if (verified && !verified.ok) return done(stale)
    const unknown = { status: 'unknown', error: '结果待核对，请查询目标状态，不要重新提交' }
    const result = await db.transaction().execute(async tx => {
      const allowed = verified ? await gate!.claim(tx,verified.value,signal)
        : auto ? await automatic(tx) : await authorizedRelay(tx)
      if (!allowed) return stale
      signal.throwIfAborted()
      const inserted = await sql`INSERT INTO agent_session_decisions(session_id,request_id,intent,result)
        VALUES(${source},${key},${intent},${JSON.stringify(unknown)}) ON CONFLICT DO NOTHING RETURNING request_id`.execute(tx)
      if (!inserted.rows.length) return stale
      if (!apply) return unknown
      const value = await apply(tx)
      await sql`UPDATE agent_session_decisions SET result=${JSON.stringify(value)}
        WHERE session_id=${source} AND request_id=${key}`.execute(tx)
      return value
    })
    // 只在事务成功提交后撤销目标会话的本机 Shell 授权。取消、过期和收据重放都不影响缓存。
    if (apply && 'approval_mode' in input && input.approval_mode === 'confirm' && 'changed' in result && result.changed)
      sessionShellGrants[backend].revoke({ownerId:identity.ownerId,sessionId:String(id)})
    async function dispatch(result: Data, message: string, toolCallId: string) {
      const first = await options.firstSend!.commit({...identity,roundId:scope.roundId},
        {session_id:Number(result.session_id),message},{toolCallId},signal).catch(()=>null)
      const { dispatch_error, ...created } = result
      return first?.kind === 'completed' && first.successful ? { ...created, first_dispatch:first.value } : result
    }
    if(apply && control?.action==='create' && 'task' in control && control.task && 'created' in result && result.created && typeof result.session_id==='number'){
      const receipt = await dispatch(result, control.task, call.id)
      await sql`UPDATE agent_session_decisions SET result=${JSON.stringify(receipt)}
        WHERE session_id=${source} AND request_id=${key} AND intent=${intent}`.execute(db)
      return done(receipt)
    }
    if (!forward || result !== unknown) return done(result)
    signal.throwIfAborted()
    // 认领后跨进程投递失败只能核对，不再次向原生客户端发送。
    const receipt = await forward().then(value => delegated ? {...value,answered_by:'gugu',label:'咕咕代答'} : value).catch(() => unknown)
    // 下一步只在本次回执中展示，持久化收据不缓存后续题目。
    const stored: Data = { ...receipt }
    delete stored.pending_interaction
    await sql`UPDATE agent_session_decisions SET result=${JSON.stringify(stored)}
      WHERE session_id=${source} AND request_id=${key} AND intent=${intent}`.execute(db)
    return done(receipt)
  }
  return {
    ...base,
    async rejectionReason(identity,id) {
      if (!await allowed(identity,new AbortController().signal)) return null
      return await base.rejectionReason?.(identity,id) ?? null
    },
    async target(identity,id,signal) {
      return await allowed(identity,signal) ? await base.target?.(identity,id,signal) ?? null : null
    },
    async creationPermission(identity, signal) {
      if (!await allowed(identity,signal)) return 'deny'
      if (options.authorizeCreate && !await options.authorizeCreate(identity, signal)) return 'deny'
      const check = options.automaticSessionWrite
      if (options.automaticEnabled && check && await db.transaction().execute(tx => check(tx, identity, signal))) return 'allow'
      return options.confirm ? 'confirm' : 'deny'
    },
    // 缺少确认通道时只允许通过自动授权的操作，perform 对其余请求拒绝执行。
    control: (options.enabled && (options.confirm || options.automaticSessionWrite) || options.authorizeCreate)
      ? (control, scope, call) => perform({
          action: 'set', session_id: control.action === 'create' ? Number(scope.identity.sessionId) : control.session_id,
        }, scope, call, true, control)
      : undefined,
    async read(identity, input, signal) {
      if (!await allowed(identity,signal)) return null
      const result = await base.read(identity, input, signal)
      const external = input.session_id > 2147483647
      // 只查交互时直接核对当前请求，历史页则按等待状态或异步卡标志补读。
      const timeline = result as { snapshot?: { status?: string }; execution_phase?: string; has_pending_interaction?: boolean }
      if (!result || 'error' in result || (input.view !== 'interaction' && input.view !== 'timeline') || !options.enabled ||
          (input.view !== 'interaction' && !timeline.has_pending_interaction && !['waiting_input', 'waiting_confirmation'].includes(String(timeline.snapshot?.status ?? timeline.execution_phase))) ||
          !options.respond || !identity.runId || !identity.sessionId || Number(identity.sessionId) === input.session_id ||
          !await base.target?.(identity as RunIdentity, input.session_id, signal)) return result
      const request: SessionInteractionInput = { action: 'get', session_id: input.session_id }
      const details = external
        ? await options.external?.('session_interact', request, hash([identity.runId, input.session_id]), identity as RunIdentity, signal)
        : (await activePrompt(options, identity as RunIdentity, request)).result
      const pending = details && publicPendingInteraction(details)
      return pending ? { ...result, pending_interaction: pending } : result
    },
    async list(identity,input,signal) {
      if (!await allowed(identity,signal)) return []
      const rows = await base.list(identity,input,signal)
      return Promise.all(rows.map(async row => {
        const current = Number(identity.sessionId) === row.session_id
        const checkBinding = options.enabled && (row.chat_type === 'c2c' || row.chat_type === 'group')
        if (!checkBinding) return { ...row, is_current: current, capabilities: directoryAccess(row, current, options) }
        // 目录已按主人过滤。单个渠道无法核验时只保留该项的读取权限。
        let bound: boolean
        try {
          bound = !!await base.target?.(identity, row.session_id, signal)
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof Error && error.name === 'AbortError') throw error
          return { ...row, is_current: current, capabilities: {
            ...directoryAccess(row, current, options, false),
            restriction_reason: '无法核验此会话绑定，请检查对应渠道的连接',
          } }
        }
        return { ...row, is_current: current, capabilities: directoryAccess(row, current, options, bound) }
      }))
    },
    interact: (input,scope,call) => perform(input,scope,call,false),
    async configure(input,scope,call) {
      const id = input.session_id
      const current = Number(scope.identity.sessionId) === id
      if (!options.enabled || !await allowed(scope.identity,scope.signal)) return done(unavailable)
      const entry = id <= 2147483647 ? await base.lookup?.(scope.identity.ownerId,id,scope.signal) : null
      if (entry?.chat_type && !await base.target?.(scope.identity,id,scope.signal)) return done(unavailable)
      if (input.action==='set' && input.revision && id<=2147483647 && !input.approval_mode && !options.desktopSettings){
        const current=await settings(db,backend,scope.identity.ownerId,id,false,undefined,true)
        if(!current||input.revision!==hash([current.version,(await sessionSettings(db,backend,scope.identity.ownerId,id)).version]))return done(stale)
      }
      if (input.action === 'rename') return perform(input, scope, call, true)
      if (input.approval_mode || (input.action === 'set' && options.desktopSettings)) return perform(input,scope,call,true)
      // 本机 IM 会话不在外部智能体可见目录中。用主人目录和实时绑定校验，不能放宽外部入口。
      const state = input.action === 'get' && input.session_id <= 2147483647 && options.enabled
        ? await settings(db,backend,scope.identity.ownerId,input.session_id,false,undefined,true) : null
      let result: ToolResult
      if (state && (state.connection || state.chat_type === 'c2c' || state.chat_type === 'group')) {
        const target = await base.target?.(scope.identity,input.session_id,scope.signal)
        if (!target) return done(unavailable)
        const config = await sessionSettings(db,backend,scope.identity.ownerId,input.session_id)
        result = done({ session_id:input.session_id, driver:'gugu', title:target.title,
          workspace_id:state.workspace ?? 'personal',version:config.version,
          model:{id:config.modelId, reasoning_effort:config.preferences[config.modelId ?? ''] ?? 'default'},
          capabilities:{change_workspace:false,change_model:false,change_reasoning:false} })
      } else {
        if (!base.configure) return done(unavailable)
        result = await base.configure(input,scope,call)
      }
      if (input.action !== 'get' || result.kind !== 'completed' || !result.successful) return result
      const data = result.value as Data
      const capabilities = data.capabilities as Data | undefined
      const { enabled } = options
      const access = {
        can_interact: enabled && !current,
        can_respond: enabled && !current && !!options.respond,
        interaction_kinds: enabled && !current && options.respond ? ['permission', 'text', 'choice', 'multi_choice', 'questions'] : [],
        change_approval_mode: enabled && !!options.confirm,
      }
      if (input.session_id > 2147483647) {
        return done({ ...data, is_current:current,
          supports_remote_interaction: access.can_respond && data.supports_remote_interaction === true,
          capabilities: { ...capabilities,
          can_interact: access.can_interact && capabilities?.can_interact === true,
          can_respond: access.can_respond && capabilities?.can_respond === true,
          interaction_kinds: access.can_respond && capabilities?.can_respond === true ? capabilities.interaction_kinds : [],
          change_approval_mode: access.change_approval_mode && capabilities?.change_approval_mode === true,
        } })
      }
      if (!enabled) return result
      if (!state) return result
      const automatic = await options.baseline(scope.identity.ownerId)
      return done({ ...data, supports_remote_interaction: access.can_respond, queued_count:entry?.queued_count, title:entry?.title ?? data.title, execution_phase:entry?.execution_phase ?? data.execution_phase,
        is_current:current, source:entry?.source ?? data.source, chat_type:entry?.chat_type ?? null,
        ...permissionState(options,scope.identity,id,automatic,state),
        revision:hash([state.version,(await sessionSettings(db,backend,scope.identity.ownerId,id)).version]),
        capabilities: { ...capabilities, ...access, ...(entry && directoryAccess(entry,current,options)),
          ...(capabilities?.change_workspace && !current && (state.active_run_id || (entry && entry.execution_phase !== 'idle'))
            ? { change_workspace: false } : {}),
          approval_modes: access.change_approval_mode ? options.automaticEnabled ? ['confirm','auto'] : ['confirm'] : [] } })
    },
  }
}
