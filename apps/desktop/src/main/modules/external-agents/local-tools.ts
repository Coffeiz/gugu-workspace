import { attachmentIssue } from '@gugu/agent/attachments/issues'
import { requestInbox } from './transfer-ipc.js'
import { readdir, lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { readTransferFiles, transferIssue } from '@gugu/core/host/sessions'
import { openLocalFile } from '@gugu/fs/node'
import { dispatchReceipt, nativeProviders, preferenceReceipt } from '@gugu/external-agents/contracts'
import { agentWorkspaceDirectories } from '../agent/workspace-queries.js'
import { withChatReasoning } from '@gugu/model-gateway/providers'
import { inheritedSessionApproval, isOrdinarySessionQuestion } from '@gugu/core/host/sessions'
import type { SessionSettings, sessionWorkspaceChange, workspaceChangeRejection } from '@gugu/core/host/sessions'
import { createHash } from 'node:crypto'
import { creationBatch } from '@gugu/agent/tools/agents/directory'
import { externalInputError, searchExternalTools, externalGuideResources, readExternalGuideResource, externalBusinessCatalog, resolveCollaboration, projectAgentResult, publicPendingInteraction, parseExternalTool, isBusinessOperation, executeBusinessTool, type ExternalBusinessHost } from '@gugu/core/host/tools'
import { waitForAgents, waitState } from '@gugu/agent/tools/agents/wait'
import { historyPage } from '@gugu/agent/sessions/history-page'
import { resolveCallTool } from '@gugu/agent/tools/meta/call-adapter'
import { parseExternalOperation, isExternalIndex, isExternalDetail, detailPrompt, externalIndexPage, mergeSessionDirectory } from '@gugu/agent/tools/meta/external'
import { readViewMediaImage } from '@gugu/agent/tools/files/view-media'
import { listPage } from '@gugu/agent/tools/sessions/directory'
import { projectToolResult } from '@gugu/agent/providers/tool-result-format'
import type { LocalTools } from '@gugu/external-agents/server'
import { DesktopError, type CoreHost } from '../../core-host.js'
import type { createDesktopAgentModelService } from '../agent/model.js'

type Row = Record<string, unknown>
export function localTools(
  host: Pick<CoreHost, 'request'>,
  models: Pick<ReturnType<typeof createDesktopAgentModelService>, 'resolveRunModelSelection' | 'listForChat'>,
  workspaces: () => Promise<readonly { id: string; name: string; available?: boolean }[]>,
  actions?: Pick<ExternalBusinessHost, 'projectLifecycle' | 'runTask'>,
  transferRoot?: string,
): Omit<LocalTools, 'check'> {
  const request = (input: Row) => host.request<Row>('external.inbox', { input })
  const inbox = (input: Row) => transferRoot ? requestInbox(transferRoot, input, request) : request(input)
  return {
    attachmentIssue, transferIssue,
    readFiles: (items, root, signal, copies) => readTransferFiles(items,
      async path => path.startsWith('/') ? null : openLocalFile(root, path), signal, {
        async validateImage(bytes, abort) {
          abort.throwIfAborted()
          const result = await inbox({ op: 'validate_image', files: [{ kind: 'image', data: bytes.toString('base64') }] })
          abort.throwIfAborted()
          if (typeof result.valid !== 'boolean') throw new Error('图片校验未完成')
          return result.valid
        },
        async received(id) {
          if (!copies || await realpath(copies) !== copies) return null
          const folder = join(copies, id)
          const info = await lstat(folder)
          if (!info.isDirectory() || Date.now() - info.mtimeMs > 7 * 86400000) return null
          const entries = await readdir(folder)
          const name = entries[0]
          if (!name || entries.length !== 1) return null
          const file = await openLocalFile(copies, id + '/' + name)
          return file && { ...file, name }
        },
      }),
    inbox,
    inheritedApproval: inheritedSessionApproval,
    ordinaryQuestion: isOrdinarySessionQuestion,
    merge: mergeSessionDirectory,listPage,
    async listModels(driver: string) {
      if (driver !== 'gugu') return null
      const catalog = await models.listForChat()
      return {
        default_model_id: catalog.defaultId ?? null,
        available_models: catalog.items.map((item) => ({
          id: item.id,
          name: item.model,
          reasoning_efforts: item.reasoningEfforts ?? [],
        })),
      }
    },
    project: projectToolResult,
    search: searchExternalTools,
    resources: externalGuideResources(),
    readResource: async (uri) => readExternalGuideResource(uri),
    resolve(input) {
      const r = resolveCallTool({ name: 'call_tool', id: 'mcp', input })
      if ('error' in r) throw new Error()
      return { name: r.call.name, args: r.call.input as Row }
    },
    wait:(args,source,read,signal)=>waitForAgents(args,'desktop','session:'+source,signal,read,false,true),
    waitState, historyPage, pendingInteraction: publicPendingInteraction,
    creationBatch, catalog: externalBusinessCatalog, collaboration:resolveCollaboration, result:projectAgentResult,
    parse: parseExternalTool, invalidInput: externalInputError,
    async call(name, args, key, valid, permissions, origin, selfRun, confirmChange) {
      valid()
      if (isBusinessOperation(name)) {
        const unavailable = async (): Promise<never> => { throw new Error('缺少桌面业务适配器') }
        return executeBusinessTool(name, args, {
          request: host.request.bind(host),
          projectLifecycle: actions?.projectLifecycle ?? unavailable,
          runTask: actions?.runTask ?? unavailable,
        }, valid, permissions)
      }
      if (isExternalDetail(name)) {
        const input = parseExternalOperation(name, args)
        if (!permissions || !await permissions.detail(detailPrompt(name, input))) return { error: '未获本次详情读取授权' }
        valid()
        if (name === 'view_media') {
          if (!('path' in input)) throw new Error('缺少图片路径')
          const { path } = input
          try {
            const root = await permissions.root()
            valid()
            const file = await openLocalFile(root, path)
            if (!file) return attachmentIssue('file_unavailable')
            const image = await readViewMediaImage({ ...file, name: path }, AbortSignal.timeout(15000))
            if (await permissions.root() !== root) return attachmentIssue('source_unavailable')
            if (!image) return attachmentIssue('media_unavailable')
            valid()
            return { image: { mimeType: image.mime, data: Buffer.from(image.bytes).toString('base64') } }
          } catch {
            valid()
            return attachmentIssue('media_unavailable')
          }
        }
        const value = await host.request('external.read', { name, args: input })
        valid()
        return value
      }
      if (name === 'list_workspaces') {
        const rows = agentWorkspaceDirectories(await workspaces())
        valid()
        const query = String(args.query ?? '').toLowerCase()
        const matches = rows.filter(row => row.available !== false && row.name.toLowerCase().includes(query))
        const page = externalIndexPage(matches, Number(args.offset ?? 0), Number(args.limit ?? 50))
        return { ...page, items: page.items.map(row => ({ workspace_id: row.id, name: row.name })) }
      }
      if(name==='session_target'){
        const entry=await host.request('external.read',{name,args:Number(args.session_id)})
        valid()
        return entry
      }
      if (isExternalIndex(name) || name === 'agent_list' || name === 'agent_read') {
        const value = await host.request('external.read', { name, args })
        valid()
        return value
      }
      if(name==='session_control'){
        if(!permissions?.write||(!origin && !permissions.cli)||origin?.driverId==='gugu')throw new Error()
        if(args.action==='create'&&args.driver==='gugu'){
          const creation = {
            title: args.title ?? '新会话', approvalMode: permissions.inheritedApproval ?? 'confirm',
            initial: Object.fromEntries(['workspace_id', 'model_id', 'reasoning_effort']
              .filter(field => args[field] !== undefined).map(field => [field, args[field]])),
          }
          const plan = await host.request<{version?:string;workspace?:string;model?:string;effort?:string;error?:string}>(
            'agent.sessions.create', { ...creation, action: 'plan' })
          valid()
          if (plan.error || !plan.version)
            return { code:'unavailable', ...plan, created:false, changed:false, error:plan.error ?? '无法生成咕咕会话创建计划' }
          const summary = '创建咕咕会话「'+creation.title+'」 · '+plan.workspace+' · '+(plan.model ?? '默认模型')+
            (plan.effort ? ' / '+plan.effort : '')+(creation.approvalMode==='auto'?' · 自动批准':' · 请求确认')+(args.task?'，立即运行并产生费用':'，不启动任务')
          if (permissions.creation) {
            const decision = permissions.creation(summary, plan.version)
            if (decision === 'planned') return plan
            if (!decision)
              return { created:false, changed:false, code:'stale_target', error:'创建计划复核失败，请重新确认咕咕会话设置' }
          } else if (!await permissions.write(summary,false)) {
            return { created:false, changed:false, code:'denied', error:'未批准创建咕咕会话' }
          }
          valid()
          const hex=createHash('sha256').update(key).digest('hex')
          const uid=[hex.slice(0,8),hex.slice(8,12),'4'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20,32)].join('-')
          const created=await host.request<{id?:number;error?:string;code?:string}>(
            'agent.sessions.create', { ...creation, action:'apply', expected:plan.version }, uid)
          const target = created.id
          if (typeof target !== 'number' || !Number.isSafeInteger(target) || target < 1)
            return { code: created.code ?? 'outcome_unknown', error: created.error ?? '请核对会话创建结果' }
          const result={created:true,session_id:target,agent:{target:'session:'+target,driver:'gugu',type: 'session'}}
          if(!args.task)return result
          try{
            valid()
            const receipt=await this.call('agent_send',{session_id:target,message:args.task},key,valid,permissions,origin,selfRun)
            if (typeof receipt === 'object' && receipt !== null && 'error' in receipt)
              return { ...result, dispatch_error: { code: 'outcome_unknown', message: '已建会话，请核对首发结果' } }
            return { ...result, first_dispatch: receipt }
          }catch{return {...result,dispatch_error:{code:'outcome_unknown',message:'请核对首发结果'}}}
        }
        const id=Number(args.session_id)
        if(!origin||args.action!=='cancel'||id===origin.sessionNumber)throw new Error()
        const { snapshot } = await host.request<{snapshot?:{revision:string,run_id:string,status:string}}>('external.read',
          {name:'agent_read',args:{session_id:id,view:'status',run_id:args.run_id}})
        valid()
        const stale = { code: 'stale_target', error: '运行已变化，请重新读取状态' }
        if (!snapshot || snapshot.run_id !== args.run_id || snapshot.status === 'stopping' || (args.revision !== undefined && snapshot.revision !== args.revision)) return stale
        const summary = snapshot.status === 'queued'
          ? '撤回咕咕会话 #' + id + ' 中指定的排队投递'
          : '停止咕咕会话 #' + id + ' 中指定的运行，已产生的操作无法回滚'
        const policy = await inbox({ op: 'local_cancel_policy', source: origin.sessionNumber,
          target: id, id: snapshot.run_id, queued: snapshot.status === 'queued' })
        valid()
        if (!await permissions.write(summary, policy.ownDispatch !== true)) return { code: 'denied', error: '未确认停止' }
        valid()
        const result = await host.request<{outcome:string}>('agent.sessions.cancelRun',
          {id,runId:args.run_id,revision:snapshot.revision})
        if (result.outcome === 'removed') return {state:'removed',status:'cancelled',run_id:null,delivery_id:args.run_id}
        if (result.outcome === 'requested') return {state:'requested',status:'stopping',run_id:args.run_id}
        if (result.outcome === 'already_completed') return {state:'already_terminal',run_id:args.run_id}
        return stale
      }
      if (name !== 'agent_send' && name !== 'agent_set') throw new Error()
      const id = Number(args.session_id)
      const requestId = createHash('sha256').update(key).digest('hex')
      if(name==='agent_send' && origin && origin.driverId!=='gugu' && permissions && origin.sessionNumber!==id) {
        if(!selfRun) return {code:'source_unavailable',error:'来源运行已失效'}
        permissions.validateSend()
        const input = { op:'local', source:origin.sessionNumber, target:id, run:selfRun, key:requestId,
          message:args.message, files:args.files, queue:args.if_busy==='queue', driver:nativeProviders[origin.driverId].name, title:origin.sessionTitle }
        return inbox(input)
      }
      type Target = { session_id: number; title: string; execution_phase: string; workspace_id?: string | number | null }
      const readTarget = () => host.request<Target | null>('external.read', { name: 'session_target', args: id })
      const entry = await readTarget()
      valid()
      if (!entry || entry.session_id !== id) return {
        code: 'target_unavailable',
        error: '会话不存在或不可访问。主人通过 IM 派发任务时，仅可向原派单会话提交内部回报，不能直接发送 IM 消息、查看或修改 IM 会话。请用 agent_list 核对目标。',
      }
      const approve = confirmChange ?? permissions?.settings
      const settingsRevision = (target: Target, version: number) => createHash('sha256')
        .update(JSON.stringify([target.session_id, target.workspace_id ?? 'personal', version])).digest('hex')
      const stale = { code: 'stale_target', error: '设置已变化，请重新读取' }
      const validateRevision = async () => {
        if (!permissions || typeof args.revision !== 'string') return true
        const current = await readTarget()
        const config = await host.request<SessionSettings>('agent.sessions.model', { id, full: true })
        valid()
        return !!current && settingsRevision(current, config.version) === args.revision
      }
      const selfRunId = origin?.driverId === 'gugu' && origin.sessionNumber === id ? selfRun : undefined
      const canSwitchWorkspace = !!selfRunId || entry.execution_phase === 'idle'
      if (name === 'agent_set' && args.workspace_id !== undefined) {
        type Plan = Awaited<ReturnType<typeof sessionWorkspaceChange>> | ReturnType<typeof workspaceChangeRejection>
        if (!await validateRevision()) return stale
        const params = { id, directoryId: args.workspace_id, requestId,
          ...(selfRunId ? { selfRun: selfRunId } : {}) }
        const plan = await host.request<Plan>('agent.sessions.workspace', { ...params, action: 'plan' })
        if ('error' in plan) return plan
        valid()
        const { result, version } = plan
        if (!result.changed || result.replayed) return result
        if (!version || !approve || !await approve(`咕咕会话 #${id}「${plan.title ?? ""}」切换工作区 ${result.previous.workspace_name} → ${result.current.workspace_name}，下轮生效。`, version))
          return { error: '需要用户确认' }
        valid()
        if (!await validateRevision()) return stale
        const applied = await host.request<Plan>('agent.sessions.setWorkspace', { ...params, action: 'apply', confirmed: version })
        return 'error' in applied ? applied : applied.result
      }
      const settings = await host.request<SessionSettings>('agent.sessions.model', {
        id,
        full: true,
        ...(name === 'agent_set' && args.action === 'set' ? { requestId } : {}),
      })
      const receipt = (result: SessionSettings) => {
        return {
          ...preferenceReceipt(id, 'gugu', {
            model_id: result.modelId,
            reasoning_effort: result.preferences[result.modelId!] ?? 'default',
          }, result.changed === true),
          replayed: result.replayed === true,
          version: result.version,
          revision: settingsRevision(entry, result.version),
        }
      }
      valid()
      if (settings.replayed) return receipt(settings)
      if (permissions && args.revision !== undefined && settingsRevision(entry, settings.version) !== args.revision)
        return stale
      const pinned = settings.modelId
      if (name === 'agent_send') {
        if (!permissions?.cli || origin)
          return { error: '未获授权，消息未发送' }
        valid()
        const selection = await models.resolveRunModelSelection(pinned ?? undefined)
        if (!selection) throw new Error()
        permissions.validateSend()
        const clientId = createHash('sha256').update(key).digest('hex').slice(0, 32)
        const result = await host.request<{ user_message_id: number; run_id: string; replayed?: boolean }>('agent.sessions.startRun', {
          id,
          text: String(args.message),
          clientId,
          model: withChatReasoning(selection.config, settings.preferences[selection.id]),
          modelId: selection.id,
          attachments: [],
          references: [],
          interactive: true,
        }).catch((error: unknown) => {
          if (error instanceof DesktopError && error.code === 'busy') return null
          throw error
        })
        if (!result) return { code: 'busy', error: '目标会话忙碌，消息未投递' }
        return dispatchReceipt(id, { message_id: result.user_message_id, run_id: result.run_id }, result.replayed ? 'replayed' : 'started')
      }
      const catalog = await models.listForChat()
      valid()
      const model_id = pinned ?? catalog.defaultId
      const current = catalog.items.find((item) => item.id === model_id)
      const before = model_id ? (settings.preferences[model_id] ?? 'default') : 'default'
      if (args.action === 'get')
        return {
          ...entry,
          version: settings.version,
          revision: settingsRevision(entry, settings.version),
          model: { id: model_id ?? null, reasoning_effort: before, reasoning_efforts: current?.reasoningEfforts ?? [] },
          capabilities: { change_workspace: canSwitchWorkspace, change_model: true, change_reasoning: !!current?.reasoningEfforts?.length },
          ...(args.list_models ? {
            available_models: catalog.items.map((item) => ({
              id: item.id,
              name: item.model,
              reasoning_efforts: item.reasoningEfforts ?? [],
            })),
          } : {}),
        }
      const next = catalog.items.find((item) => item.id === (args.model_id ?? model_id))
      const effort = String(args.reasoning_effort ?? (next && settings.preferences[next.id]) ?? 'default')
      if (!next || (effort !== 'default' && !next.reasoningEfforts?.includes(effort)))
        return { error: '模型或档位不可用' }
      if (next.id === model_id && effort === before) return receipt({ ...settings, modelId: next.id, changed: false })
      if (
        !approve || !(await approve(
          '咕咕 · ' +
            entry.title +
            '\n' +
            model_id +
            ' / ' +
            before +
            ' → ' +
            next.id +
            ' / ' +
            effort +
            '。切换模型可能改变费用和数据接收方。',
          settings.version,
        ))
      )
        return { error: '需要确认' }
      valid()
      if (!await validateRevision()) return stale
      const result = await host.request<SessionSettings>('agent.sessions.model', {
        id,
        full: true,
        modelId: next.id,
        effort,
        version: settings.version,
        requestId,
      })
      return receipt(result)
    },
  }
}
