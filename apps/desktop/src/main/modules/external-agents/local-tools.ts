import { openLocalFile } from '@gugu/fs/node'
import { dispatchReceipt, nativeProviders, preferenceReceipt } from '@gugu/external-agents/contracts'
import { agentWorkspaceDirectories } from '../agent/workspace-queries.js'
import { withChatReasoning } from '@gugu/model-gateway/providers'
import type { SessionSettings, sessionWorkspaceChange } from '@gugu/core/host/sessions'
import { createHash } from 'node:crypto'
import {
  searchExternalTools, externalBusinessCatalog, parseExternalTool,
  isBusinessOperation, executeBusinessTool, type ExternalBusinessHost,
  resolveCallTool,
  parseExternalOperation,
  isExternalIndex, isExternalDetail, detailPrompt, readViewMediaImage,
  mergeSessionDirectory,
  projectToolResult,
} from '@gugu/core/host/tools'
import type { LocalTools } from '@gugu/external-agents/server'
import type { CoreHost } from '../../core-host.js'
import type { createDesktopAgentModelService } from '../agent/model.js'

type Row = Record<string, unknown>
export function localTools(
  host: Pick<CoreHost, 'request'>,
  models: Pick<ReturnType<typeof createDesktopAgentModelService>, 'resolveRunModelSelection' | 'listForChat'>,
  workspaces: () => Promise<readonly { id: string; name: string; available?: boolean }[]>,
  actions?: Pick<ExternalBusinessHost, 'projectLifecycle' | 'runTask'>,
): Omit<LocalTools, 'check'> {
  return {
    merge: mergeSessionDirectory,
    project: projectToolResult,
    search: searchExternalTools,
    resolve(input) {
      const r = resolveCallTool({ name: 'call_tool', id: 'mcp', input })
      if ('error' in r) throw new Error()
      return { name: r.call.name, args: r.call.input as Row }
    },
    catalog: externalBusinessCatalog,
    parse: parseExternalTool,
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
            if (!file) return { error: '图片不存在或不可访问' }
            const image = await readViewMediaImage({ ...file, name: path }, AbortSignal.timeout(15000))
            if (!image || await permissions.root() !== root) return { error: '图片不可读取或超出限制' }
            valid()
            return { image: { mimeType: image.mime, data: Buffer.from(image.bytes).toString('base64') } }
          } catch {
            valid()
            return { error: '图片不存在、格式不支持或工作区已变化' }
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
        return rows.filter(row => row.available !== false && row.name.toLowerCase().includes(query))
          .slice(0, Number(args.limit ?? 50)).map(row => ({ workspace_id: row.id, name: row.name }))
      }
      if (isExternalIndex(name) || name === 'session_list' || name === 'session_read') {
        const value = await host.request('external.read', { name, args })
        valid()
        return value
      }
      if (name !== 'session_send' && name !== 'session_set') throw new Error()
      const id = Number(args.session_id)
      const requestId = createHash('sha256').update(key).digest('hex')
      const entry = await host.request<{ session_id: number; title: string; execution_phase: string } | null>(
        'external.read', { name: 'session_target', args: id })
      valid()
      if (!entry || entry.session_id !== id) return {
        code: 'target_unavailable',
        error: '会话不存在或不可访问。IM 仅支持主人派发任务的当轮向原会话回信，不能查看或修改 IM 会话。请用 session_list 核对目标。',
      }
      const approve = confirmChange ?? permissions?.settings
      if (name === 'session_set' && args.workspace_id !== undefined) {
        type Plan = Awaited<ReturnType<typeof sessionWorkspaceChange>>
        const params = { id, directoryId: args.workspace_id, requestId,
          ...(origin?.driverId === 'gugu' && origin.sessionNumber === id && selfRun ? { selfRun } : {}) }
        const plan = await host.request<Plan>('agent.sessions.workspace', { ...params, action: 'plan' })
        valid()
        const { result, version } = plan
        if (!result.changed || result.replayed) return result
        if (!version || !approve || !await approve(`咕咕会话 #${id}「${plan.title ?? ""}」切换工作区 ${result.previous.workspace_name} → ${result.current.workspace_name}，下轮生效。`, version))
          return { error: '需要用户确认' }
        valid()
        return (await host.request<Plan>('agent.sessions.setWorkspace', { ...params, action: 'apply', confirmed: version })).result
      }
      const settings = await host.request<SessionSettings>('agent.sessions.model', {
        id,
        full: true,
        ...(name === 'session_set' && args.action === 'set' ? { requestId } : {}),
      })
      function receipt(result: SessionSettings) {
        return {
          ...preferenceReceipt(id, 'gugu', {
            model_id: result.modelId,
            reasoning_effort: result.preferences[result.modelId!] ?? 'default',
          }, result.changed === true),
          replayed: result.replayed === true,
          version: result.version,
        }
      }
      valid()
      if (settings.replayed) return receipt(settings)
      const pinned = settings.modelId
      if (name === 'session_send') {
        if (!origin || origin.driverId === 'gugu' || !permissions || origin.sessionNumber === id)
          return { error: '未获授权，消息未发送' }
        valid()
        const selection = await models.resolveRunModelSelection(pinned ?? undefined)
        if (!selection) throw new Error()
        permissions.validateSend()
        const clientId = createHash('sha256').update(key).digest('hex').slice(0, 32)
        const result = await host.request<{ user_message_id: number; run_id: string; replayed?: boolean }>('agent.sessions.startRun', {
          id,
          text: String(args.message),
          agentSource: { id: origin.sessionNumber, title: origin.sessionTitle, driver: nativeProviders[origin.driverId].name },
          clientId,
          model: withChatReasoning(selection.config, settings.preferences[selection.id]),
          modelId: selection.id,
          attachments: [],
          references: [],
          interactive: true,
        })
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
          model: { id: model_id ?? null, reasoning_effort: before },
          capabilities: { change_workspace: !!selfRun || entry.execution_phase === 'idle', change_model: true, change_reasoning: !!current?.reasoningEfforts?.length },
          ...(args.include_models ? {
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
