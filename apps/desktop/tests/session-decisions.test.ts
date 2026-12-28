import { createDesktopSessionDelivery } from '../src/main/modules/agent/sessions/session-delivery.js'
import { registerBackgroundWait,flushBackgroundWaits,readBackgroundWakeCandidates,createAgentInbox } from '@gugu/core/agent'
import { waitForAgents } from '@gugu/agent/tools/agents/wait'
import { collaborationInputError, collaborationDirectory,resolveAgentAction,collaborationCall,collaborationEventName,projectAgentResult } from '@gugu/agent/tools/agents/directory'
import { createSessionApprovalCommand } from '@gugu/core/agent-sessions'
import { createSessionInteractTool, createSessionSetTool, listPage } from '@gugu/agent/tools/sessions/directory'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'kysely'
import { expect, it } from 'vitest'
import { initializeSqlite, openSqliteRuntime } from '@gugu/core/data'
import { collectSessionEvents, createDesktopAgentSession, startSessionTracking, subscribeSession, wakeSessionTracking, createTrackingCommand } from '@gugu/core/host/sessions'
import { createSqliteAgentAdmission } from '@gugu/core/host/run'
import type { RunCheckpoint } from '@gugu/core/agent'
import { createSqliteAgentRunStore, createSqliteAgentRunLeasePort } from '@gugu/core/agent'
import { loadSqliteAgentRunSecret } from '@gugu/core/agent'
import { sessionShellGrants } from '@gugu/core/agent'
import { createSqliteToolConfirmation, sessionAutomatic, withSessionDecisions, createSqlAgentSessionDirectoryReader } from '@gugu/core/host/sessions'

it('自动模式下修改自身权限强制确认且不会串到其他运行', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-searcher-mcp-'))
  try {
    const path = join(directory, 'core.db')
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const { db } = runtime
      const session = await db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '合成主会话'))
      const { identity } = await createSqliteAgentAdmission(db).prepare(ownerId, {
        session_id: session.id, message: '合成请求',
      })
      const secret = await loadSqliteAgentRunSecret(db, path)
      const store = createSqliteAgentRunStore(db, secret, { async writeHistory() {} })
      const lease = await createSqliteAgentRunLeasePort(db).acquire(identity)
      if (!lease) throw new Error('未获得运行租约')
      const checkpoint = { identity, version: 0, sequence: 0, status: 'running', phase: 'provider',
        context: null } as RunCheckpoint<unknown>
      await store.create(checkpoint, lease, [])
      const summaries = new Map<string,string>()
      const confirm = createSqliteToolConfirmation(db, async () => true, 'session_set',
        async (_tx,_identity,_input,snapshot) => summaries.get(snapshot.targetsDigest + snapshot.versionsDigest)!)
      let automatic = true
      const directoryReader = createSqlAgentSessionDirectoryReader(db,'sqlite')
      const port = withSessionDecisions(directoryReader, {
        db, backend:'sqlite', enabled:true, automaticEnabled:true, summaries, confirm,
        async baseline(){ return automatic }, async submit(){ throw new Error('不应代批') },
      })
      const input = { action:'set', session_id:session.id, approval_mode:'confirm' } as const
      const call = { id:'decision',name:'session_set',input }
      const scope = { identity, roundId:'round-a', resolution:null, signal:new AbortController().signal,
        async execute():Promise<never>{throw new Error('不能跳过确认')} }
      const validate = createSessionInteractTool(port).validate!
      const choice = {session_id:session.id,action:'respond',interaction_id:'pending',option_id:'a'}
      expect(validate(choice).success).toBe(true)
      for (const extra of [{option_ids:['a']},{answer:'b'},{ownerId},{confirm:true},{expected:'x'},
        {option_id:undefined,option_ids:['a','a']}]) expect(validate({...choice,...extra}).success).toBe(false)
      expect(createSessionSetTool(port).validate!({...input,workspace_id:1}).success).toBe(false)
      const withoutGate = withSessionDecisions(directoryReader, {
        db, backend:'sqlite', enabled:true, automaticEnabled:true,
        async baseline(){ return true }, async submit(){ throw new Error('不应代批') },
      })
      expect(await withoutGate.configure!(input,scope,call)).toMatchObject({successful:false})
      for (const reachable of [true,false]) {
        const notices:string[] = []
        const group = withSessionDecisions(directoryReader, {
          db, backend:'sqlite', enabled:false, automaticEnabled:true,
          async privateHandoff(origin,text){ expect(origin).toEqual(identity); notices.push(text); return reachable },
          async baseline(){ throw new Error('不可修改群权限') }, async submit(){ throw new Error('不可代批') },
        })
        const result = await group.configure!(input,scope,call)
        expect(notices).toHaveLength(1)
        expect(JSON.stringify(result)).not.toContain(`#${session.id}`)
        expect(JSON.stringify(result).includes('private_handoff')).toBe(reachable)
      }
      await sql`UPDATE agent_sessions SET chat_type='c2c' WHERE id=${session.id}`.execute(db)
      await sql`INSERT INTO desktop_im_sessions(owner_id,platform,connection_id,session_id)
        VALUES(${ownerId.replaceAll('-','')},'qq','synthetic-private',${session.id})`.execute(db)
      const tool = createSessionSetTool(port)
      const group = await db.transaction().execute(tx => createDesktopAgentSession(tx,ownerId,'合成群聊'))
      await sql`UPDATE agent_sessions SET chat_type='group' WHERE id=${group.id}`.execute(db)
      await sql`INSERT INTO desktop_im_sessions(owner_id,platform,connection_id,session_id)
        VALUES(${ownerId.replaceAll('-','')},'qq','synthetic-group',${group.id})`.execute(db)
      const list = (source:string) => port.list(identity,{source,limit:10},scope.signal)
      expect(await list('web')).toHaveLength(0)
      expect(await list('qq')).toEqual(expect.arrayContaining([
        expect.objectContaining({session_id:session.id,source:'qq',chat_type:'c2c',is_current:true}),
        expect.objectContaining({session_id:group.id,source:'qq',chat_type:'group',is_current:false}),
      ]))
      const groupGet = {action:'get' as const,session_id:group.id}
      expect(await port.configure!(groupGet,scope,call)).toMatchObject({successful:true,value:{
        source:'qq',chat_type:'group',effective_scope:'default',
        capabilities:{send:false,get_settings:true,change_approval_mode:false,approval_scopes:[],restriction_reason:expect.any(String)},
      }})
      expect(await port.configure!({...input,session_id:group.id},scope,call)).toMatchObject({
        successful:false,value:{code:'read_only_session'},
      })
      expect(await directoryReader.target!(identity,group.id,scope.signal)).toBeNull()
      let ownerVerified = true
      const inGroup = withSessionDecisions(directoryReader,{
        db,backend:'sqlite',enabled:false,automaticEnabled:true,
        async authorizeGroupRead(){return ownerVerified},
        async baseline(){return true},async submit(){throw new Error('群聊配置只读')},
      })
      const here = {...scope,identity:{...identity,sessionId:String(group.id)}}
      const inspect = () => createSessionSetTool(inGroup).execute({action:'get'},here,call)
      expect(await inspect()).toMatchObject({successful:true,value:{is_current:true,chat_type:'group'}})
      expect(await inGroup.configure!({...groupGet,session_id:session.id},here,call)).toMatchObject({successful:false})
      ownerVerified = false
      expect(await inspect()).toMatchObject({successful:false})
      const grants = sessionShellGrants.sqlite
      grants.approve(identity,'host')
      const other = {...identity,sessionId:String(group.id)}
      grants.approve(other,'other')
      for (const get of [{action:'get'},{action:'get',session_id:session.id}]) {
        expect(await tool.execute(get,scope,{...call,input:get})).toMatchObject({
          successful:true,value:{session_id:session.id,approval_mode:'auto',capabilities:{change_approval_mode:true},
            default_mode:'auto',session_mode:null,run_mode:null,effective_mode:'auto',effective_scope:'default',
            shell_grants:{host:true,isolated:false}},
        })
      }
      const omitted = {action:'set',approval_mode:'confirm'}
      const pending = await tool.execute(omitted,scope,{...call,input:omitted})
      expect(pending.kind).toBe('waiting')
      if (pending.kind !== 'waiting') throw new Error('缺少确认')
      const prompt = await db.transaction().execute(tx => confirm.describe(tx, identity, pending.interaction))
      expect(prompt.body).toContain('auto → confirm')
      expect(await sessionAutomatic(db,'sqlite',ownerId,session.id,true,identity.runId)).toBe(true)
      const resolution = {status:'confirmed' as const,interactionId:pending.interaction.id,receiptId:'owner-choice'}
      const approved = {...scope,resolution}
      const execute = () => tool.execute(omitted,approved,{...call,input:omitted})
      expect(await execute()).toMatchObject({successful:false})
      await sql`UPDATE desktop_agent_confirmation_intents SET receipt_id=${resolution.receiptId}
        WHERE interaction_id=${resolution.interactionId}`.execute(db)
      expect(await port.configure!({...input,approval_scope:'session'},approved,call)).toMatchObject({successful:false})
      automatic = false
      expect(await execute()).toMatchObject({successful:false})
      automatic = true
      expect(grants.active(identity)).toBe(true)
      const results = await Promise.all([execute(),execute()])
      expect(grants.active(identity)).toBe(false)
      expect(grants.permits(other,'other')).toBe(true)
      expect(await tool.execute({action:'get'},scope,call)).toMatchObject({value:{
        default_mode:'auto',session_mode:null,run_mode:'confirm',effective_mode:'confirm',effective_scope:'run',
        shell_grants:{host:false,isolated:false},
      }})
      expect(await createSessionApprovalCommand(db, 'sqlite')(ownerId, session.id, { action: 'read' }))
        .toMatchObject({ effective_mode: 'confirm', effective_scope: 'run', session_mode: null })
      grants.approve(identity,'renewed')
      expect(results.filter(r => r.kind==='completed' && r.mutated)).toHaveLength(1)
      expect(await execute()).toMatchObject({value:{replayed:true,current:'confirm'}})
      expect(grants.permits(identity,'renewed')).toBe(true)
      grants.revoke(identity)
      grants.revoke(other)
      expect(await port.configure!({...input,approval_mode:'auto'},approved,call)).toMatchObject({successful:false})
      expect(await sessionAutomatic(db,'sqlite',ownerId,session.id,true,identity.runId)).toBe(false)
      expect(await sessionAutomatic(db,'sqlite',ownerId,session.id,true,'other-run')).toBe(true)
      const queued = {...input,delivery_id:'queued-run'}
      const next = {...call,id:'queued-choice',input:queued}
      expect(await port.configure!(queued,scope,next)).toMatchObject({successful:false})
      await sql`INSERT INTO agent_session_send_receipts
        (session_id,run_id,round_id,tool_call_id,target_session_id,message_id,target_run_id,dispatch)
        VALUES(${session.id},${identity.runId},'1','send',${session.id},1,'queued-run','queued')`.execute(db)
      const queueGate = await port.configure!(queued,scope,next)
      if (queueGate.kind !== 'waiting') throw new Error('排队授权缺少确认')
      const choiceId = queueGate.interaction.id
      await db.transaction().execute(tx => confirm.describe(tx,identity,queueGate.interaction))
      await sql`UPDATE desktop_agent_confirmation_intents SET receipt_id='queued-approval'
        WHERE interaction_id=${choiceId}`.execute(db)
      const apply = () => port.configure!(queued,{...scope,resolution:{
        ...resolution,interactionId:choiceId,receiptId:'queued-approval'}},next)
      await sql`UPDATE agent_session_send_receipts SET dispatch='cancelled'`.execute(db)
      expect(await apply()).toMatchObject({successful:false})
      await sql`UPDATE agent_session_send_receipts SET dispatch='queued'`.execute(db)
      expect(await apply()).toMatchObject({mutated:true})
      for (const run of ['inserted','queued-run',identity.runId]) {
        await sql`UPDATE agent_sessions SET active_run_id=${run} WHERE id=${session.id}`.execute(db)
        expect(await sessionAutomatic(db,'sqlite',ownerId,session.id,true,run)).toBe(run==='inserted')
      }
      await sql`UPDATE agent_sessions SET context_epoch=context_epoch+1 WHERE id=${session.id}`.execute(db)
      expect(await sessionAutomatic(db,'sqlite',ownerId,session.id,true,identity.runId)).toBe(true)

      // 咕咕向外部会话调档时，按来源权限决定是否出卡，不能在确认前提交。
      let autoSettings = false
      let applied = 0
      let version = 'v1'
      const targetId = 2147483649
      const settingsPort = withSessionDecisions({
        ...directoryReader,
        async target() { return { session_id:targetId, title:'外部', source:null } },
      }, {
        db, backend:'sqlite', enabled:true, automaticEnabled:true, confirm, summaries,
        async baseline(){ return false }, async desktopSettings(){ return autoSettings },
        async submit(){ throw new Error('错误的目标') },
        async external(name,args) {
          expect(name).toBe('session_set')
          if (!args.expected) return { version, summary:'推理档位 low → high' }
          expect(args.expected).toBe(version)
          applied++
          return {changed:true}
        },
      })
      const change = { action:'set',session_id:targetId,reasoning_effort:'high' } as const
      const edit = { id:'effort',name:'session_set',input:change }
      const card = await settingsPort.configure!(change,scope,edit)
      if (card.kind !== 'waiting') throw new Error('调档未进入会话权限卡')
      expect(applied).toBe(0)
      expect((await db.transaction().execute(tx => confirm.describe(tx,identity,card.interaction))).body).toContain('low → high')
      const answer = {...scope,resolution:{...resolution,interactionId:card.interaction.id,receiptId:'model-choice'}}
      await sql`UPDATE desktop_agent_confirmation_intents SET receipt_id='model-choice'
        WHERE interaction_id=${card.interaction.id}`.execute(db)
      autoSettings = true
      version = 'v2'
      expect(await settingsPort.configure!(change,answer,edit)).toMatchObject({successful:false})
      expect(applied).toBe(0)
      version = 'v1'
      expect(await settingsPort.configure!(change,answer,edit)).toMatchObject({successful:true})
      const direct = {...edit,id:'auto-effort'}
      expect(await settingsPort.configure!(change,scope,direct)).toMatchObject({successful:true})
      expect(await settingsPort.configure!(change,scope,direct)).toMatchObject({value:{replayed:true}})
      expect(applied).toBe(2)

      // 外部已收取应答后断线，重建端口也不能向驱动重复投递。
      const respond = createSqliteToolConfirmation(db,async () => true,'session_interact',async () => '合成选择')
      const remote = {...choice, action:'respond' as const,session_id:2147483648}
      const operation = {id:'external',name:'session_interact',input:remote}
      let submitted = 0
      const bridge = () => withSessionDecisions({
        ...createSqlAgentSessionDirectoryReader(db,'sqlite'),
        async target() { return {session_id:remote.session_id,title:'外部',source:null} },
      },{
        db,backend:'sqlite',enabled:true,automaticEnabled:true,respond,
        async baseline(){ return false }, async submit(){ throw new Error('错误的目标') },
        async external(_,args) {
          if (!args.expected) return {version:'current',summary:'合成选择'}
          submitted++
          throw new Error('模拟投递后失联')
        },
      })
      const gate = await bridge().interact!(remote,scope,operation)
      if (gate.kind !== 'waiting') throw new Error('未创建应答确认')
      const resume = {...scope,resolution:{...resolution,interactionId:gate.interaction.id,receiptId:'owner-reply'}}
      await sql`UPDATE desktop_agent_confirmation_intents SET receipt_id='owner-reply'
        WHERE interaction_id=${gate.interaction.id}`.execute(db)
      expect(await bridge().interact!(remote,resume,operation)).toMatchObject({successful:false,value:{status:'unknown'}})
      expect(await bridge().interact!(remote,resume,operation)).toMatchObject({value:{status:'unknown',replayed:true}})
      expect(submitted).toBe(1)
    } finally { await runtime.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it('跟踪连续等待事件，恢复不重发，停止后不再通知', { timeout: 15000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gugu-tracking-'))
  try {
    const path = join(dir, 'test.db')
    await initializeSqlite(path)
    const {runtime,ownerId} = await openSqliteRuntime(path)
    const {db} = runtime
    let close: (() => Promise<void>) | undefined
    try {
      const source = await db.transaction().execute(tx => createDesktopAgentSession(tx,ownerId,'合成来源'))
      const delivery_id = 'synthetic-delivery'
      const tracking = createTrackingCommand(db,'sqlite')
      const silent = 'silent'
      expect(await subscribeSession(db,source.id,2147483648,silent)).toMatchObject({notify:[],tracking:true})
      expect(await subscribeSession(db,source.id,2147483648,silent,['completed'])).toMatchObject({notify:[],tracking:true})
      for (const step of ['interaction:one','completed']) {
        await collectSessionEvents(db,'sqlite',{external:async()=>step})
        expect(await tracking(ownerId,source.id,{action:'status',delivery_id:silent}))
          .toEqual({tracking:step !== 'completed',event:step.split(':')[0]})
        expect((await sql`SELECT event FROM agent_session_notifications`.execute(db)).rows).toHaveLength(0)
      }
      expect(await subscribeSession(db,source.id,2147483648,'disabled',[])).toMatchObject({tracking:false})
      await subscribeSession(db,source.id,2147483648,delivery_id,['interaction'])
      let state: string | undefined
      let ack = Promise.withResolvers<void>()
      const notices: string[] = []
      const start = () => startSessionTracking(db,'sqlite',{
        external: async () => state,
        async notify(id,_,owner,delivery) {
          expect([id,owner.replaceAll('-',''),delivery]).toEqual([source.id,ownerId.replaceAll('-',''),delivery_id])
          notices.push(delivery)
          ack.resolve()
        },
      },err => ack.reject(err))
      close = start()
      const samples = []
      for (let i = 0; i < 100; i++) {
        ack = Promise.withResolvers<void>()
        state = 'interaction:' + i
        const before = performance.now()
        wakeSessionTracking('sqlite')
        await ack.promise
        samples.push(performance.now() - before)
      }
      await close()
      close = start()
      await close()
      expect(notices).toHaveLength(100)
      expect((await sql`SELECT id FROM site_notifications`.execute(db)).rows).toHaveLength(0)
      let attempts = 0
      state = 'interaction:retry'
      await collectSessionEvents(db,'sqlite',{external:async()=>state,async notify(){attempts++;return 'retry'}})
      await sql`UPDATE agent_session_notifications SET due=0`.execute(db)
      const drain = () => collectSessionEvents(db,'sqlite',{async notify(){attempts++}})
      await Promise.all([drain(),drain()])
      expect(attempts).toBe(2)
      state = 'interaction:stale'
      await collectSessionEvents(db,'sqlite',{external:async()=>state})
      const p95 = samples.sort((a,b) => a-b)[94]!
      console.info('隔离 SQLite 跟踪 100 次，P95 毫秒',p95)
      expect(p95).toBeLessThan(2000)
      expect(await tracking(ownerId,source.id,{action:'stop',delivery_id})).toEqual({tracking:false,event:'interaction'})
      state = 'completed'
      close = start()
      await close()
      expect(notices).toHaveLength(100)
    } finally { await close?.(); await runtime.close() }
  } finally { await rm(dir,{recursive:true,force:true}) }
})

it('输入栏与执行器按会话取权限，拒绝跨用户、旧版本和被宿主禁用的写入', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-approval-'))
  try {
    const path = join(directory, 'core.db')
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const { db } = runtime
      const { id } = await db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '测试权限', undefined, 'auto'))
      const request = createSessionApprovalCommand(db, 'sqlite')
      const read = { action: 'read' }
      const initial = await request(ownerId, id, read)
      expect(initial).toMatchObject({ effective_mode: 'auto', effective_scope: 'session', default_mode: 'confirm' })
      expect(await sessionAutomatic(db, 'sqlite', ownerId, id, false)).toBe(true)
      const change = { action: 'set', mode: 'confirm', version: initial.version }
      const identity = { ownerId, sessionId: String(id), runId: 'test' }
      sessionShellGrants.sqlite.approve(identity, 'local')
      await expect(request('11111111-1111-4111-8111-111111111111', id, change)).rejects.toMatchObject({ code: 'not_found' })
      await expect(request(ownerId, 0, change)).rejects.toMatchObject({ code: 'invalid_request' })
      expect(await request(ownerId, id, change)).toMatchObject({ effective_mode: 'confirm', session_mode: 'confirm' })
      expect(sessionShellGrants.sqlite.active(identity)).toBe(false)
      expect(await sessionAutomatic(db, 'sqlite', ownerId, id, true)).toBe(false)
      await expect(request(ownerId, id, { ...change, mode: 'auto' })).rejects.toMatchObject({ code: 'conflict' })
      const blocked = createSessionApprovalCommand(db, 'sqlite', false)
      const policy = await blocked(ownerId, id, read)
      expect(policy.effective_scope).toBe('host')
      await expect(blocked(ownerId, id, { ...change, mode: 'auto', version: policy.version })).rejects.toMatchObject({ code: 'conflict' })
      expect(await request(ownerId, 0, read)).toMatchObject({ effective_scope: 'default', effective_mode: 'confirm' })
    } finally { await runtime.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it.each(['c2c','group'] as const)('主人 %s 回信仅可送达原始连接，重试不重复投递或通知', async chatType => {
  const { admitDesktopImEvent, prepareDesktopImEvent } = await import('@gugu/core/host/im')
  const { desktopScheduleImConnection } = await import('@gugu/core/host/tasks')
  const { ownerImReplySource, deliverImReply } = await import('@gugu/core/host/sessions')
  const dir = await mkdtemp(join(tmpdir(), 'gugu-im-reply-'))
  try {
    const path = join(dir, 'test.db')
    await initializeSqlite(path)
    const {runtime,ownerId} = await openSqliteRuntime(path)
    const {db} = runtime
    try {
      const target = { platform: 'qq' as const, botId: 'test-bot', boundUserId: 'owner',
        chatType, recipient: chatType === 'group' ? 'test-group' : 'owner' }
      const connection = { platform: target.platform, connectionId: desktopScheduleImConnection(target) }
      await admitDesktopImEvent(db, ownerId, { ...connection, eventKey: 'test-reply', sealedEvent: 'AQ==' })
      const event = await prepareDesktopImEvent(db, ownerId, { ...connection, chatType,
        ...(chatType === 'group' && { ownerPlatformUserId: 'owner' }) })
      const {identity} = await createSqliteAgentAdmission(db).prepare(ownerId, {
        session_id: event!.sessionId, client_message_id: event!.clientId, message: '合成任务',
      })
      const grant = (verified: boolean) => ownerImReplySource(db, identity, async () => verified, async () => target)
      expect(await grant(false)).toBeNull()
      expect(await ownerImReplySource(db, identity, async () => true, async () => ({ ...target, botId: 'changed' }))).toBeNull()
      expect(await ownerImReplySource(db, { ...identity, runId: '旧运行' }, async () => true, async () => target)).toBeNull()
      expect(await grant(true)).toMatchObject({ session_id: event!.sessionId, replyTarget: target })
      const request = { source: event!.sessionId, external: 2147483649, delivery: 'test-delivery', text: '合成结果', target }
      const sent: unknown[] = []
      const reply = (change = {}, owner = ownerId) => deliverImReply(db, owner, { ...request, ...change }, async p => sent.push(p))
      const { bindSessionDirectory } = await import('../src/main/modules/agent/sessions/external-directory.js')
      const { sessionSend } = await bindSessionDirectory({
        list: async () => [], read: async () => null, target: async () => null,
      }, { commit: async () => { throw new Error('不应发起内置投递') } }, async (_, params) => {
        if (params.name === 'platforms') return ['gugu','codex']
        expect(params.source).toMatchObject({session_id:request.source,replyTarget:target})
        return {run_id:request.delivery}
      }, db, () => grant(true))
      const dispatch = await sessionSend.commit({...identity,roundId:'test'}, {
        session_id:request.external, message:'执行合成任务', notify:['completed'],
      }, {toolCallId:'test'}, new AbortController().signal)
      expect(dispatch).toMatchObject({successful:true,value:{delivery_id:request.delivery}})
      // 跟踪表已有同一投递号的不同目标时，原始发送回执仍能用于核对。
      const conflict = await sessionSend.commit({...identity,roundId:'test'}, {
        session_id:request.external + 1, message:'合成跟踪冲突',
      }, {toolCallId:'conflict'}, new AbortController().signal)
      expect(conflict).toMatchObject({ successful:true, value:{
        run_id:request.delivery, tracking:false, tracking_error:expect.any(String),
      } })
      expect(await reply({ external: request.external + 1 })).toBe('unavailable')
      expect(await reply({ delivery: 'another' })).toBe('unavailable')
      expect(await reply({ source: request.source + 1 })).toBe('unavailable')
      expect(await reply({ target: { ...target, botId: 'changed' } })).toBe('unavailable')
      if (chatType === 'group')
        expect(await reply({ target: { ...target, recipient: '另一合成群' } })).toBe('unavailable')
      expect(await reply({}, 'other')).toBe('unavailable')
      expect(await Promise.all([reply(),reply()])).toEqual(expect.arrayContaining(['sent','unavailable']))
      await collectSessionEvents(db, 'sqlite', { external: async () => 'completed', notify: async () => { sent.push('重复通知') } })
      expect(sent).toEqual([chatType === 'group' ? {target,text:request.text}
        : {target:{platform:'qq',chatType},connectionId:connection.connectionId,text:request.text}])
      const uncertain = {...request, delivery:'uncertain'}
      await subscribeSession(db, request.source, request.external, uncertain.delivery)
      await expect(deliverImReply(db, ownerId, uncertain, async () => { throw new Error('模拟传输中断') })).rejects.toThrow()
      expect(await reply(uncertain)).toBe('unavailable')
      const completed = { ...request, delivery: 'already-completed' }
      await subscribeSession(db, request.source, request.external, completed.delivery)
      await collectSessionEvents(db, 'sqlite', { external: async () => 'completed', notify: async () => {} })
      expect(await reply(completed)).toBe('unavailable')
      expect(sent).toHaveLength(1)
    } finally { await runtime.close() }
  } finally { await rm(dir,{recursive:true,force:true}) }
})

it('统一协作只投影活动，创建确认重放不重复建会话', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-agent-control-'))
  try {
    const path = join(directory, 'core.db')
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const { db } = runtime
      const session = await db.transaction().execute((tx) => createDesktopAgentSession(tx, ownerId, '合成来源'))
      const { identity } = await createSqliteAgentAdmission(db).prepare(ownerId, {
        session_id: session.id,
        message: '合成私密标记',
      })
      const store = createSqliteAgentRunStore(db, await loadSqliteAgentRunSecret(db, path), { async writeHistory() {} })
      const lease = await createSqliteAgentRunLeasePort(db).acquire(identity)
      if (!lease) throw new Error('未获得运行租约')
      const checkpoint = {
        identity, version: 0, sequence: 1, round: 1, status: 'running', phase: 'provider', context: null,
      } as RunCheckpoint<unknown>
      await store.create(checkpoint, lease,
        [{ id: 'round', identity, sequence: 1, round: 1, type: 'round_start', payload: {} }])
      for (const [index, name] of ['shell', 'mcp_private_name'].entries()) {
        await store.commit({
          identity, lease, expectedVersion: index, history: null, interactionReceipt: null,
          checkpoint: { ...checkpoint, version: index + 1, sequence: index + 2, phase: 'tools' },
          events: [{ id: 'activity-' + index, identity, sequence: index + 2, round: 1, type: 'tool_call',
            payload: { name, toolCallId: '合成私密标记' + index, input: '合成私密标记' } }],
        })
      }
      const summaries = new Map<string, string>()
      const confirm = createSqliteToolConfirmation(
        db,
        async () => true,
        'session_set',
        async (_tx, _identity, _input, snapshot) => summaries.get(snapshot.targetsDigest + snapshot.versionsDigest)!,
      )
      const stopped: string[] = []
      const enteredFirstSend = Promise.withResolvers<void>()
      const finishFirstSend = Promise.withResolvers<void>()
      let firstSendCount = 0
      const port = withSessionDecisions(createSqlAgentSessionDirectoryReader(db, 'sqlite'), {
        db,
        backend: 'sqlite',
        enabled: true,
        automaticEnabled: true,
        summaries,
        confirm,
        initialSettings: {
          async models() {
            return { items: [{ id: 'synthetic-model', reasoningEfforts: ['high'] }] }
          },
          async directories() {
            return [{ id: 'desktop:11111111-2222-4333-8444-555555555555', name: '合成工作区' }]
          },
        },
        firstSend: {
          async commit() {
            firstSendCount++
            enteredFirstSend.resolve()
            await finishFirstSend.promise
            throw new Error('合成首发中断')
          },
        },
        async cancelRun(target) {
          stopped.push(target.runId)
          return true
        },
        async baseline() {
          return true
        },
        async submit() {
          throw new Error('不应代批')
        },
      })
      const scope = {
        identity,
        roundId: 'round',
        resolution: null,
        signal: new AbortController().signal,
        async execute(): Promise<never> {
          throw new Error('不能跳过确认')
        },
      }
      const read = () => port.read(identity, { session_id: session.id, view: 'status', limit: 1 }, scope.signal)
      const result = await read()
      expect(result).toMatchObject({
        messages: [],
        snapshot: { run_id: identity.runId, round: 1, phase: 'tool', active_count: 2, active_tools: expect.arrayContaining([
          { name: 'shell', status: 'running' }, { name: 'tool', status: 'running' },
        ].map(tool => expect.objectContaining(tool))) },
      })
      expect(JSON.stringify(result)).not.toMatch(/合成私密标记|mcp_private_name/)
      for (const size of [32, 4096]) {
        await sql`WITH RECURSIVE n(i) AS (SELECT ${size === 32 ? 2 : 33} UNION ALL SELECT i+1 FROM n WHERE i<${size})
          INSERT INTO agent_messages(session_id,message_seq,role,content,created_at)
          SELECT ${session.id},i,'user','合成私密标记',CURRENT_TIMESTAMP FROM n`.execute(db)
        const timings: number[] = []
        for (let n = 0; n < 35; n++) {
          const start = performance.now()
          const current = await read()
          if (n >= 5) timings.push(performance.now() - start)
          expect(current).toMatchObject({ messages: [], snapshot: { active_count: 2 } })
        }
        timings.sort((a, b) => a - b)
        if (process.env.AGENT_READ_BENCH)
          console.info({ size, median: (timings[14]! + timings[15]!) / 2, p90: timings[26] })
      }
      await sql`UPDATE agent_messages SET run_id=${identity.runId}
        WHERE session_id=${session.id} AND message_seq=4094`.execute(db)
      const historyArgs = { session_id: session.id, view: 'history' as const, before_seq: 4096, limit: 3 }
      const body = await port.read(identity, historyArgs, scope.signal)
      const withTools = await port.read(identity, { ...historyArgs, include_tools: true }, scope.signal)
      expect(body).toMatchObject({ messages: [{ seq: 4093 }, { seq: 4094 }, { seq: 4095 }] })
      expect(body).not.toHaveProperty('tools')
      expect(withTools).toMatchObject({
        messages: (body as { messages: unknown[] }).messages,
        tools: expect.arrayContaining([expect.objectContaining({ name: 'shell', status: 'running', anchor_seq: 4094 })]),
      })
      await expect(port.read(identity, { ...historyArgs, before_seq: 4094, include_tools: true }, scope.signal))
        .resolves.toMatchObject({ tools: [] })
      const logSession = await db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '合成历史'))
      await sql`INSERT INTO agent_messages(session_id,message_seq,role,content,created_at) VALUES
        (${logSession.id},1,'user','合成提问','2026-01-01T00:00:00.000Z'),
        (${logSession.id},2,'assistant','合成回答','2026-01-01T00:00:02.000Z')`.execute(db)
      const toolAt = Date.parse('2026-01-01T00:00:01.000Z')
      await sql`INSERT INTO agent_activity(session_id,run_id,tool_id,name,state,started,updated,seq)
        VALUES (${logSession.id},'history-run','tool','合成私密工具名','success',${toolAt},${toolAt + 10},1)`.execute(db)
      const timeline = { session_id: logSession.id, view: 'timeline' as const, limit: 1 }
      const newest = await port.read(identity,timeline,scope.signal)
      expect(newest).toMatchObject({ items: [{ type:'message', role:'assistant', content:'合成回答' }] })
      if (!newest || !('next_cursor' in newest) || !newest.next_cursor) throw new Error('历史缺少游标')
      const older = await port.read(identity,{ ...timeline, limit:2, cursor:newest.next_cursor },scope.signal)
      expect(older).toMatchObject({ items: [{ type:'message', role:'user' },
        { type:'tool', name:'tool', status:'success', elapsed_ms:10 }], next_cursor:null })
      await expect(port.read(identity,{ ...timeline, session_id:session.id, cursor:newest.next_cursor },scope.signal))
        .resolves.toMatchObject({ error: expect.any(String) })
      expect(resolveAgentAction('agent_read', { view: 'search', queries: ['合成'] }, ['session_search'], true)).toBeNull()
      const tool = createSessionSetTool(port)
      const input = { action: 'create', driver: 'gugu', title: '合成新会话',
        model_id: 'synthetic-model', reasoning_effort: 'high', workspace_id: 'desktop:11111111-2222-4333-8444-555555555555' }
      const call = { id: 'create', name: 'session_set', input }
      const count = async () =>
        (await sql`SELECT id FROM agent_sessions WHERE title='合成新会话'`.execute(db)).rows.length
      const configuredCreate = { ...input, model_id: '暂未接入的合成模型' }
      await expect(tool.execute(configuredCreate, scope, { ...call, id: 'configured-create', input: configuredCreate }))
        .resolves.toMatchObject({ successful: false, mutated: false, value: { code: 'not_found' } })
      expect(await count()).toBe(0)
      const pending = await tool.execute(input, scope, call)
      if (pending.kind !== 'waiting') throw new Error('新建缺少确认')
      expect(await count()).toBe(0)
      await db.transaction().execute((tx) => confirm.describe(tx, identity, pending.interaction))
      const resolution = { status: 'confirmed' as const, interactionId: pending.interaction.id, receiptId: 'confirmed' }
      await sql`UPDATE desktop_agent_confirmation_intents SET receipt_id=${resolution.receiptId}
        WHERE interaction_id=${resolution.interactionId}`.execute(db)
      const execute = () => tool.execute(input, { ...scope, resolution }, call)
      expect(await execute()).toMatchObject({ successful: true, value: { created: true } })
      expect(await execute()).toMatchObject({ successful: true, value: { replayed: true } })
      expect(await count()).toBe(1)
      const configured = await sql<{ id: number }>`SELECT id FROM agent_sessions WHERE title='合成新会话'`.execute(db)
      const id = configured.rows[0]!.id
      const { sessionSettings } = await import('@gugu/core/host/sessions')
      await expect(sessionSettings(db, 'sqlite', ownerId, id)).resolves.toMatchObject({
        modelId: 'synthetic-model', preferences: { 'synthetic-model': 'high' },
      })
      const binding = await sql<{ value: string }>`SELECT session_context AS value FROM agent_sessions WHERE id=${id}`.execute(db)
      expect(binding.rows[0]?.value).toContain(input.workspace_id)
      expect(await sessionAutomatic(db, 'sqlite', ownerId, id, true)).toBe(false)
      expect(firstSendCount).toBe(0)
      const withTask = { ...input, title: '合成首发失败会话', task: '核对待办' }
      const withTaskCall = { ...call, id: 'create-with-task', input: withTask }
      const taskGate = await tool.execute(withTask, scope, withTaskCall)
      if (taskGate.kind !== 'waiting') throw new Error('带任务新建缺少确认')
      await db.transaction().execute(tx => confirm.describe(tx, identity, taskGate.interaction))
      const taskResolution = { ...resolution, interactionId: taskGate.interaction.id, receiptId: 'create-with-task' }
      await sql`UPDATE desktop_agent_confirmation_intents SET receipt_id=${taskResolution.receiptId}
        WHERE interaction_id=${taskResolution.interactionId}`.execute(db)
      const executeTask = () => tool.execute(withTask, { ...scope, resolution: taskResolution }, withTaskCall)
      const firstTask = executeTask()
      try {
        await Promise.race([enteredFirstSend.promise, firstTask.then(() => { throw new Error('首发未执行') })])
        expect(await executeTask()).toMatchObject({
          successful: true, value: { created: true, replayed: true, dispatch_error: { code: 'outcome_unknown' } },
        })
      } finally {
        finishFirstSend.resolve()
      }
      expect(await firstTask).toMatchObject({
        successful: true, value: { created: true, agent: { driver: 'gugu' }, dispatch_error: { code: 'outcome_unknown' } },
      })
      expect(firstSendCount).toBe(1)
      expect((await sql`SELECT id FROM agent_sessions WHERE title='合成首发失败会话'`.execute(db)).rows).toHaveLength(1)

      const source = await db.transaction().execute((tx) => createDesktopAgentSession(tx, ownerId, '合成等待者'))
      const { identity: parent } = await createSqliteAgentAdmission(db).prepare(ownerId, { session_id: source.id, message: '合成等待' })
      const parentLease = await createSqliteAgentRunLeasePort(db).acquire(parent)
      if (!parentLease) throw new Error('未获得来源运行租约')
      await store.create({ identity: parent, version: 0, sequence: 0, status: 'running',
        phase: 'provider', context: null } as RunCheckpoint<unknown>, parentLease, [])
      const cancellation = {
        action: 'cancel',
        session_id: session.id,
        run_id: identity.runId,
        revision: String((result as { snapshot: { revision: string } }).snapshot.revision),
      }
      const stopCall = { id: 'stop', name: 'session_set', input: cancellation }
      const otherScope = { ...scope, identity: parent }
      expect(await tool.execute(cancellation, scope, stopCall)).toMatchObject({ successful: false })
      expect(await tool.execute({ ...cancellation, revision: 'old' }, otherScope, stopCall)).toMatchObject({
        successful: false,
      })
      expect(await tool.execute({ ...cancellation, run_id: 'old' }, otherScope, stopCall)).toMatchObject({
        successful: false,
      })
      await sql`UPDATE agent_run_checkpoints SET version=version+1 WHERE session_id=${session.id}`.execute(db)
      expect(await tool.execute(cancellation, otherScope, stopCall)).toMatchObject({ successful: false })
      const delivery = createDesktopSessionDelivery(db, () => {})
      const send = (key: string, queue: boolean) => delivery.sessionSend.commit(
        { ...parent, roundId: '1' }, { session_id: session.id, message: '合成队列消息', ...(queue && { if_busy: 'queue' as const }) },
        { toolCallId: key }, scope.signal)
      expect(await send('busy', false)).toMatchObject({ successful: false, value: { code: 'busy' } })
      expect((await sql`SELECT id FROM agent_messages WHERE content='合成队列消息'`.execute(db)).rows).toHaveLength(0)
      for (const race of [false, true]) {
        const queued = await send('enqueue-' + race, true)
        expect(queued).toMatchObject({ successful: true, value: { dispatch: 'queued' } })
        expect(await send('enqueue-' + race, true)).toMatchObject({ successful: true, mutated: false, value: { dispatch: 'replayed' } })
        expect(await delivery.sessionSend.commit({ ...parent, roundId: '1' },
          { session_id: session.id, message: '同键不同内容', if_busy: 'queue' },
          { toolCallId: 'enqueue-' + race }, scope.signal)).toMatchObject({ successful: false, value: { code: 'conflict' } })
        if (queued.kind !== 'completed') throw new Error('缺少排队收据')
        const delivery_id = (queued.value as { delivery_id: string }).delivery_id
        const status = () => port.read(parent, { session_id: session.id, view: 'status', delivery_id, limit: 1 }, scope.signal)
        const before = await status()
        expect(before).toMatchObject({ snapshot: { status: 'queued', active_count: 0 } })
        const remove = { ...cancellation, run_id: delivery_id, revision: (before as { snapshot: { revision: string } }).snapshot.revision }
        const cancelCall = { ...stopCall, input: remove, id: 'remove-' + race }
        const gate = await tool.execute(remove, otherScope, cancelCall)
        if (gate.kind !== 'waiting') throw new Error('撤回缺少确认')
        await db.transaction().execute(tx => confirm.describe(tx, parent, gate.interaction))
        const confirmed = { ...resolution, interactionId: gate.interaction.id, receiptId: 'remove-' + race }
        await sql`UPDATE desktop_agent_confirmation_intents SET receipt_id=${confirmed.receiptId}
          WHERE interaction_id=${confirmed.interactionId}`.execute(db)
        if (race) {
          // 模拟目标调度器在确认窗口打开后先领取了这一项。
          await sql`UPDATE agent_session_send_receipts SET dispatch='started'
            WHERE target_session_id=${session.id} AND target_run_id=${delivery_id} AND dispatch='queued'`.execute(db)
        }
        const removed = await tool.execute(remove, { ...otherScope, resolution: confirmed }, cancelCall)
        if (race) {
          expect(removed).toMatchObject({ successful: false, mutated: false })
          expect(await status()).toMatchObject({ snapshot: { status: 'running' } })
        } else {
          expect(removed).toMatchObject({ value: { state: 'removed', delivery_id } })
          expect(await status()).toMatchObject({ snapshot: { status: 'cancelled' } })
        }
      }
      const { cancelVerifiedDesktopSession } = await import('@gugu/core/host/sessions')
      await expect(cancelVerifiedDesktopSession(db, ownerId, session.id, identity.runId,
        cancellation.revision, scope.signal)).resolves.toBe('stale_target')
      expect((await sql`SELECT 1 FROM agent_run_controls
        WHERE session_id=${session.id} AND run_id=${identity.runId} AND cancel_requested=1`.execute(db)).rows).toHaveLength(0)
      for (const race of [false, true]) {
        const receipt = await delivery.sessionSend.commit({ ...parent, roundId: '1' },
          { session_id: session.id, message: '合成跨入口撤回 ' + race, if_busy: 'queue' },
          { toolCallId: 'mcp-remove-' + race }, scope.signal)
        if (receipt.kind !== 'completed' || !receipt.successful) throw new Error('未获得 MCP 排队回执')
        const runId = (receipt.value as { delivery_id: string }).delivery_id
        const readQueued = () => port.read(parent, { session_id: session.id, view: 'status', run_id: runId, limit: 1 }, scope.signal)
        const queued = await readQueued()
        if (!queued || !('snapshot' in queued) || !queued.snapshot) throw new Error('没有排队快照')
        const verified = () => cancelVerifiedDesktopSession(db, ownerId, session.id, runId, queued.snapshot!.revision, scope.signal)
        if (race) {
          await sql`UPDATE agent_session_send_receipts SET dispatch='started'
            WHERE target_session_id=${session.id} AND target_run_id=${runId}`.execute(db)
          await expect(verified()).resolves.toBe('stale_target')
          expect(await readQueued()).toMatchObject({ snapshot: { status: 'running' } })
        } else {
          await expect(verified()).resolves.toBe('removed')
          await expect(verified()).resolves.toBe('already_completed')
          expect(await readQueued()).toMatchObject({ snapshot: { status: 'cancelled' } })
        }
      }
      expect(stopped).toEqual([])
      const targets = [{ target: 'session:' + session.id, run_id: identity.runId }]
      const registered = await waitForAgents(
        { targets, background: true },
        ownerId,
        'session:' + source.id,
        scope.signal,
        async () => {
          const current = await port.read(
            parent,
            { session_id: session.id, view: 'status', run_id: identity.runId, limit: 1 },
            scope.signal,
          )
          return current && 'snapshot' in current ? (current.snapshot as { status: string }) : null
        },
        false,
        true,
      )
      expect(registered).toMatchObject({ state: 'registered' })
      if (!registered.wait_id) throw new Error('未登记等待')
      const wake = {
        toolCallId: 'peer',
        targets,
        mode: 'all' as const,
        onInteraction: 'return' as const,
        waitId: registered.wait_id,
        deadlineMs: Date.now() + 60000,
      }
      for (let n = 0; n < 2; n++) await db.transaction().execute((tx) => registerBackgroundWait(tx, parent, wake))
      const reverse = { ...wake, waitId: 'reverse', targets: [{ target: 'session:' + source.id, run_id: parent.runId }] }
      await db.transaction().execute(tx => registerBackgroundWait(tx, identity, reverse))
      const inbox = createAgentInbox(db, await loadSqliteAgentRunSecret(db, path))
      const flush = () => flushBackgroundWaits(db, ownerId, Date.now() + 2000, inbox.enqueueBackgroundWait)
      expect(await flush()).toBe(1)
      expect(JSON.stringify(await inbox.pending(identity))).toContain('cycle')
      expect(await flush()).toBe(0)
      await sql`UPDATE agent_run_checkpoints SET status='completed' WHERE session_id=${session.id}`.execute(db)
      await sql`UPDATE agent_peer_waits SET check_ms=0`.execute(db)
      await expect(flushBackgroundWaits(db, ownerId, Date.now() + 2000, async () => {
        throw new Error('合成入箱故障')
      })).rejects.toThrow('合成入箱故障')
      expect(await inbox.pending(parent)).toHaveLength(0)
      expect(await Promise.all([flush(), flush()])).toEqual(expect.arrayContaining([1, 0]))
      expect(await readBackgroundWakeCandidates(db, ownerId)).toContainEqual(parent)
      expect(await inbox.pending(parent)).toHaveLength(1)
      await sql`UPDATE agent_sessions SET source='qq',chat_type='group' WHERE id=${source.id}`.execute(db)
      expect(await readBackgroundWakeCandidates(db, ownerId)).not.toContainEqual(parent)
      const revoked = { ...wake, waitId: 'revoked', toolCallId: 'revoked' }
      await db.transaction().execute(tx => registerBackgroundWait(tx, parent, revoked))
      expect(await flush()).toBe(0)
      expect(await inbox.pending(parent)).toHaveLength(1)
      const deleted = await db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '合成待删除来源'))
      const removed = { ...parent, sessionId: String(deleted.id), runId: 'removed-run' }
      await db.transaction().execute(tx => registerBackgroundWait(tx, removed, { ...wake, waitId: 'removed' }))
      await sql`DELETE FROM agent_sessions WHERE id=${deleted.id}`.execute(db)
      expect(await flush()).toBe(0)
      expect(await readBackgroundWakeCandidates(db,ownerId)).not.toContainEqual(removed)
    } finally {
      await runtime.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('协作分页在路由前适配整数字符串，保留范围与类型检查', () => {
  const grants = ['session_list', 'session_read', 'agent_inspect']
  for (const [name, args] of [
    ['agent_list', { type: 'session' }],
    ['agent_read', { target: 'session:42' }],
    ['agent_read', { target: 'child:0123abcd' }],
  ] as const) {
    for (const limit of [5, '5']) {
      const input = { tool_name: name, arguments: { ...args, limit } }
      const call = collaborationCall({ id: 'test', name: 'call_tool', input }, grants)
      expect(call?.input).toMatchObject({ arguments: { limit: 5 } })
    }
    for (const limit of ['0', '51', '3.1', '1e1', '', true, null, ['5']]) {
      expect(resolveAgentAction(name, { ...args, limit }, grants)).toBeNull()
    }
  }
})

it('协作按已授权分支转换整数和布尔值，保留正文和目标引用类型', () => {
  const grants = ['session_list', 'session_read', 'session_set', 'session_send', 'agent_wait', 'agent_message']
  const target = 'session:42'
  const targets = [{ target, run_id:'run' }]
  expect(resolveAgentAction('agent_wait', { targets, timeout:'10' }, grants)?.args.timeout).toBe(10)
  expect(resolveAgentAction('agent_set', { target, list_models:'false' }, grants)?.args.list_models).toBe(false)
  expect(resolveAgentAction('agent_list', { include_creators:'true' }, grants)?.args.include_creators).toBe(true)
  expect(resolveAgentAction('agent_create', {
    type:'subagent', agent_id:'builtin:searcher', task:'123', allow_background_report:'true',
  }, grants)?.args).toMatchObject({ task:'123', allowBackgroundReport:true })
  expect(resolveAgentAction('agent_send', { target, message:123 }, grants)).toBeNull()
  expect(resolveAgentAction('agent_wait', { targets:[{ target, run_id:1 }] }, grants)).toBeNull()
  const error = collaborationInputError({ id:'call', name:'call_tool', input:{
    tool_name:'agent_list', arguments:{ status:'completed' },
  } }, grants)
  expect(error?.value).toMatchObject({ error:'tool_input_invalid', tool:'agent_list',
    issues:[{ path:'status', rule:'enum' }], received:{ field:'status', value:'completed' } })
})

it('单个私聊绑定查询异常只禁用该项，混合目录保留其他会话', async () => {
  const row = { title:'测试', updated_at:'2026-01-02', execution_phase:'idle' as const }
  const port = withSessionDecisions({
    async list() {
      return [
        { ...row, session_id:1, source:'web' },
        { ...row, session_id:2, source:'qq', chat_type:'c2c' },
        { ...row, session_id:3, source:'telegram', chat_type:'c2c' },
      ]
    },
    async read() { return null },
    async target(_identity, id) {
      if (id === 3) throw new Error('合成绑定查询异常')
      return { session_id:id, title:'测试', source:'qq' }
    },
  }, {
    db: {} as Parameters<typeof withSessionDecisions>[1]['db'], backend:'sqlite', enabled:true,
    automaticEnabled:false, async baseline(){ return false }, async submit(){ throw new Error() },
  })
  const identity = { ownerId:'test', sessionId:'4', runId:'test' }
  const input = { platform:'all', status:'all' as const, limit:20 }
  const rows = await port.list(identity, input, new AbortController().signal)
  expect(rows.map(row => row.capabilities?.send)).toEqual([true, true, false])
  expect(rows[2]?.capabilities).toMatchObject({ get_settings:false, restriction_reason:expect.any(String) })
  await expect(port.list(identity, input, AbortSignal.abort())).rejects.toThrow()
})

it('协作授权按动作裁剪，拒绝旧名、混合分支和伪造身份', () => {
  const { tools, grants } = collaborationDirectory([{ name: 'session_list', schema: {} }])
  expect(tools.map((t) => t.name)).toEqual(['agent_list'])
  expect(resolveAgentAction('agent_create', { type: 'session', driver: 'gugu' }, grants)).toBeNull()
  expect(resolveAgentAction('session_list', {}, grants)).toBeNull()
  for (const input of [{ owner: 'other' }, { limit: 0 }, { limit: '3.5' }, { type: 'subagent' }]) {
    expect(resolveAgentAction('agent_list', input, grants)).toBeNull()
  }
  expect(
    resolveAgentAction(
      'agent_set',
      { target: 'session:5', action: 'set', revision: 'r', model_id: 'm', workspace_id: 'personal' },
      ['session_set'],
    ),
  ).toBeNull()
  expect(
    resolveAgentAction('agent_read', { target: 'session:5', view: 'history', run_id: 'a' }, ['session_read']),
  ).toBeNull()
  expect(
    resolveAgentAction(
      'agent_wait',
      { targets: [{ target: 'session:5', run_id: 'a' }], background: true },
      ['session_read'],
      true,
    ),
  ).toBeNull()
})

it('设置查询只公开普通设置，隐藏审批状态和宿主版本', () => {
  const result = projectAgentResult('agent_set', {
    session_id: 42, revision: 'internal', version: 7, workspace_id: 'personal',
    model: { id: 'model', reasoning_efforts: ['high'] }, available_models: [],
    capabilities: { change_model: true, can_interact: true, change_approval_mode: true },
    permission_stats: {}, approval_mode: 'auto',
  })
  expect(result).toMatchObject({
    target: 'session:42', workspace_id: 'personal', model: { id: 'model', reasoning_efforts: ['high'] },
    available_models: [], capabilities: { change_model: true },
  })
  for (const field of ['revision', 'version', 'permission_stats', 'approval_mode',
    'capabilities.can_interact', 'capabilities.change_approval_mode']) {
    expect(result).not.toHaveProperty(field)
  }
})

it('等待精确绑定执行，循环、取消和未知状态不会误报完成', async () => {
  const a = { target: 'session:1', run_id: 'a' },
    b = { target: 'session:2', run_id: 'b' }
  const signal = new AbortController().signal
  const stop = new AbortController()
  const read = async () => ({ status: 'running', run_id: 'b' })
  expect(await waitForAgents({ targets: [b], background: true }, 'test', a.target, signal, read))
    .toMatchObject({ code: 'unsupported', error: expect.stringContaining('background') })
  const first = waitForAgents({ targets: [b] }, 'test', a.target, stop.signal, read)
  expect(await waitForAgents({ targets: [a] }, 'test', b.target, signal, read)).toMatchObject({ code: 'cycle' })
  stop.abort()
  await expect(first).rejects.toThrow()
  expect(
    await waitForAgents({ targets: [b] }, 'test', a.target, signal, async () => ({
      status: 'completed',
      run_id: 'next',
    })),
  ).toMatchObject({ state: 'unknown' })
  await expect(waitForAgents({ targets: [b] }, 'test', a.target, signal,
    async () => ({ status:'waiting_input', run_id:'b', revision:'confirmed-version' })))
    .resolves.toMatchObject({ state:'interaction', results:[{ target:b.target, run_id:'b', status:'waiting_input' }] })
  const targets = [b, { target: 'child:0123abcd' }]
  const unavailable = async ({ target }: { target: string }) =>
    target === b.target ? { status: 'completed', run_id: 'b' } : { status: 'unknown' }
  expect(await waitForAgents({ targets, mode: 'any' }, 'test', a.target, signal, unavailable, true))
    .toMatchObject({ state: 'ready', pending: [{ target: 'child:0123abcd' }] })
  expect(await waitForAgents({ targets, mode: 'all' }, 'test', a.target, signal, unavailable, true))
    .toMatchObject({ state: 'unknown' })
  const mixed = async ({ target }: { target: string }) =>
    target === b.target ? { status: 'completed', run_id: 'b' } : { status: 'waiting_input' }
  for (const [mode, state] of [
    ['any', 'ready'],
    ['all', 'interaction'],
  ]) {
    expect(await waitForAgents({ targets, mode }, 'test', a.target, signal, mixed, true)).toMatchObject({ state })
  }
  expect(await waitForAgents({ targets: [b], timeout: 1 }, 'test', a.target, signal, read)).toMatchObject({
    state: 'timed_out',
    timed_out: true,
  })
})

it('目录翻页复核来源和已读前缀，空目录仍能发现可创建类型', async () => {
  const rows = [1, 2, 3].map((session_id) => ({ session_id, updated_at: '2026-01-01T00:00:00Z' }))
  const page = (source: string, cursor?: string) =>
    listPage({ limit: 2, include_creators: true, cursor }, source, ['gugu'], async (n) => rows.slice(0, n))
  const first = await page('a')
  if (!first.next_cursor) throw new Error('未提供下一页')
  expect(first.sessions).toEqual(rows.slice(0, 2))
  expect(await page('a', first.next_cursor)).toMatchObject({ sessions: [rows[2]], next_cursor: null })
  expect(await page('b', first.next_cursor)).toMatchObject({ code: 'expired' })
  rows.length = 0
  expect(await page('a', first.next_cursor)).toMatchObject({ code: 'expired' })
  expect(await page('a')).toMatchObject({ sessions: [], creators: [{ driver: 'gugu', create: 'confirm' }] })
})

it('读取阻塞仍能中断、超时并释放同来源的等待', async () => {
  const controller = new AbortController()
  const input = { targets: [{ target: 'session:2', run_id: 'b' }], timeout: 1 }
  const stalled = () => new Promise<never>(() => {})
  const wait = (signal: AbortSignal) => waitForAgents(input, 'slow', 'session:1', signal, stalled)
  const first = wait(controller.signal)
  controller.abort()
  await expect(first).rejects.toThrow()
  expect(await wait(new AbortController().signal)).toMatchObject({ state: 'timed_out', timed_out: true })
})

it('仅接受统一工具名和明确授权，转发不能绕过校验', () => {
  for (const name of ['agent_message', 'agent_inspect', 'session_send', 'session_read', 'session_list', 'session_set']) {
    const call = { id: 'direct', name, input: {} }
    expect(collaborationCall(call)).toBeNull()
    expect(collaborationCall({ ...call, name: 'call_tool', input: { tool_name: name, arguments: {} } }, [name])).toBeNull()
  }
  const target = 'session:2'
  const input = { target, message: '排队验证', if_busy: 'queue' }
  expect(collaborationCall({ name: 'agent_send', id: 'no-grant', input })).toBeNull()
  expect(resolveAgentAction('agent_send', input, ['session_send'])?.args).toMatchObject({ if_busy: 'queue' })
  expect(resolveAgentAction('agent_send', input, ['session_send'], true)).toBeNull()
  expect(resolveAgentAction('agent_set', { target, approval_mode: 'confirm' }, ['session_set'])).toBeNull()
  expect(resolveAgentAction('agent_set', { target, workspace_id: 'desktop:' + '-'.repeat(36) }, ['session_set'])).toBeNull()
})

it('公开协作工具的分支拒绝未声明字段与空值', () => {
  const grants = ['session_list', 'session_read', 'session_send', 'session_search', 'session_interact',
    'session_set', 'session_control', 'agent_message', 'agent_inspect', 'agent_wait', 'agent_cancel', 'parent']
  const target = 'session:2'
  const child = 'child:1234abcd'
  const settings = { target }
  expect(resolveAgentAction('agent_create', {
    type: 'subagent', driver: 'gugu', agent_id: 'builtin:searcher', task: '核对',
  }, grants)).toBeNull()
  expect(resolveAgentAction('agent_create', { lifecycle: 'persistent' }, grants)).toBeNull()
  expect(resolveAgentAction('agent_read', { target }, grants)?.action).toBe('readSessionHistory')
  expect(resolveAgentAction('agent_read', { target:child }, grants)?.action).toBe('readSubagentHistory')
  for (const extra of [{ action:'get' }, { revision:'v' }, { approval_mode:'auto' },
    { action:'respond', interaction_id:'i', answer:'继续' }, { model_id:'m', workspace_id:'personal' }]) {
    expect(resolveAgentAction('agent_set', { target, ...extra }, grants)).toBeNull()
  }
  expect(resolveAgentAction('agent_cancel', { target:child }, grants)).toBeNull()
  expect(resolveAgentAction('agent_cancel', { target, run_id:'r', revision:'v' }, grants)).toBeNull()
  const request = { target, request_id: 'request' }
  expect(resolveAgentAction('agent_respond', { ...request, response: { decision: 'allow_once' } }, grants))
    .toMatchObject({ action: 'respondToSession', args: { action: 'respond', session_id: 2,
      interaction_id: 'request', decision: 'allow_once' } })
  for (const response of [{ decision: 'always_allow' }, { text: '答复', decision: 'deny' }, { option_ids: ['a', 'a'] }]) {
    expect(resolveAgentAction('agent_respond', { ...request, response }, grants)).toBeNull()
  }
  expect(resolveAgentAction('agent_respond', { ...request, response: { text: '答复' } }, ['session_read'])).toBeNull()
  const examples = [
    ['agent_list', { type: 'subagent' }],
    ['agent_list', { type: 'subagent', limit: 6, cursor: 'opaque', include_creators: true }],
    ['agent_list', { type: 'session', limit: 50 }],
    ['agent_create', { type: 'subagent', agent_id: 'builtin:searcher', task: '核对' }],
    ['agent_create', { type: 'session', driver: 'gugu', model_id: '合成模型', reasoning_effort: 'high' }],
    ['agent_read', { target, limit: 3 }],
    ['agent_read', { target: child, cursor: 'opaque' }],
    ['agent_send', { target, message: '核对', if_busy: 'queue' }],
    ['agent_send', { target: child, message: '核对' }],
    ['agent_send', { target: 'parent', message: '完成' }],
    ['agent_set', { target, list_models: true }],
    ['agent_set', { ...settings, model_id: 'm' }],
    ['agent_set', { ...settings, workspace_id: 'personal' }],
    ['agent_cancel', { target, delivery_id: 'd' }],
    ['agent_cancel', { target: child, run_id: 'child-run' }],
    ['agent_wait', {}],
    ['agent_wait', { targets: [{ target, run_id: 'r' }, { target: child }], timeout: 600 }],
  ] as const
  for (const [name, input] of examples) {
    expect(resolveAgentAction(name, input, grants), name).not.toBeNull()
    expect(resolveAgentAction(name, { ...input, caller_id: '伪造' }, grants), name).toBeNull()
    expect(resolveAgentAction(name, null, grants), name).toBeNull()
  }
  expect(resolveAgentAction('agent_read', { target, run_id: 'r', query: '核对' }, grants)).toBeNull()
  expect(resolveAgentAction('agent_read', { target, view: 'history', around_message_id: '2147483648' }, grants)).toBeNull()
  for (const [count, valid] of [[1024, true], [1025, false]] as const) {
    const cursor = 'x'.repeat(count)
    expect(!!resolveAgentAction('agent_read', { target, cursor }, grants)).toBe(valid)
  }
  for (const timeout of [0, 601, '1.5', 1.5]) {
    expect(resolveAgentAction('agent_wait', { timeout, targets: [{ target, run_id: 'r' }] }, grants)).toBeNull()
  }
})

it('持久取消和空建按控制能力开放，带首发创建另外核对投递权限', () => {
  const target = 'session:2'
  const create = { type: 'session' }
  const cancel = { target, run_id: 'r' }
  const operation = (name: string, args: unknown, source: string[], external = false) =>
    resolveAgentAction(name, args, source, external)
  const settings = { name: 'session_set', schema: { collaborationControl: true } }
  const { tools, grants } = collaborationDirectory([settings])
  expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['agent_create', 'agent_cancel']))
  for (const external of [false, true]) {
    const input = external ? {} : create
    expect(operation('agent_create', input, grants, external)).toMatchObject({ args: { action: 'create', driver: 'gugu' } })
    expect(operation('agent_create', { ...input, driver: 'codex' }, grants, external))
      .toMatchObject({ args: { action: 'create', driver: 'codex' } })
    expect(operation('agent_create', { ...input, driver: null }, grants, external)).toBeNull()
  }
  expect(collaborationEventName('session_control', { action:'create' })).toBe('agent_create')
  expect(collaborationEventName('session_set', { action:'cancel' })).toBe('agent_cancel')
  expect(collaborationEventName('session_interact', { action:'respond' })).toBe('agent_respond')
  expect(collaborationEventName('agent_inspect', { childId:'0123abcd' })).toBe('agent_read')
  expect(operation('agent_cancel', cancel, grants)).not.toBeNull()
  for (const allowed of [grants, [...grants, 'session_send', 'deny:agent_send']]) {
    for (const external of [false, true]) {
      expect(operation('agent_create', { ...(external ? {} : create), task: '合成任务' }, allowed, external)).toBeNull()
      expect(operation('agent_cancel', cancel, allowed, external)).not.toBeNull()
    }
  }
  expect(operation('agent_create', { ...create, task: '合成任务' }, [...grants, 'session_send'])).not.toBeNull()
  expect(operation('agent_cancel', cancel, ['session_set', 'session_send'])).toBeNull()
})
