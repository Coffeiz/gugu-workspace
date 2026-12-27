import { createSessionApprovalCommand } from '@gugu/core/agent-sessions'
import { createSessionInteractTool, createSessionSetTool } from '@gugu/agent/tools/sessions/directory'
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
      expect(await reply({ external: request.external + 1 })).toBe('unavailable')
      expect(await reply({ delivery: 'another' })).toBe('unavailable')
      expect(await reply({ source: request.source + 1 })).toBe('unavailable')
      expect(await reply({ target: { ...target, botId: 'changed' } })).toBe('unavailable')
      expect(await reply({}, 'other')).toBe('unavailable')
      expect(await Promise.all([reply(),reply()])).toEqual(expect.arrayContaining(['sent','unavailable']))
      await collectSessionEvents(db, 'sqlite', { external: async () => 'completed', notify: async () => { sent.push('重复通知') } })
      expect(sent).toEqual([chatType === 'group' ? {target,text:request.text}
        : {target:{platform:'qq',chatType},connectionId:connection.connectionId,text:request.text}])
      const uncertain = {...request, delivery:'uncertain'}
      await subscribeSession(db, request.source, request.external, uncertain.delivery)
      await expect(deliverImReply(db, ownerId, uncertain, async () => { throw new Error('模拟传输中断') })).rejects.toThrow()
      expect(await reply(uncertain)).toBe('unavailable')
      expect(sent).toHaveLength(1)
    } finally { await runtime.close() }
  } finally { await rm(dir,{recursive:true,force:true}) }
})
