import { withChatReasoning } from '@gugu/model-gateway/providers'
import type { SessionSettings, sessionWorkspaceChange } from '@gugu/core/host/sessions'
import { createHash } from 'node:crypto'
import type { DesktopAgentMessage, DesktopAgentSession } from '@gugu/core/desktop'
import {
  searchGrantedTools,
  resolveCallTool,
  externalToolCatalog,
  parseExternalOperation,
  isExternalIndex,
  type ExternalIndex,
} from '@gugu/core/host/tools'
import type { LocalTools } from '@gugu/external-agents/server'
import type { CoreHost } from '../../core-host.js'
import type { createDesktopAgentModelService } from '../agent/model.js'

type Row = Record<string, unknown>
export function localTools(
  host: Pick<CoreHost, 'request'>,
  models: Pick<ReturnType<typeof createDesktopAgentModelService>, 'resolveRunModelSelection' | 'listForChat'>,
  confirm: LocalTools['confirm'],
  workspaces: () => Promise<readonly { id: string; name: string; available?: boolean }[]>,
): Omit<LocalTools, 'check'> {
  return {
    confirm,
    search: searchGrantedTools,
    resolve(input) {
      const r = resolveCallTool({ name: 'call_tool', id: 'mcp', input })
      if ('error' in r) throw new Error()
      return { name: r.call.name, args: r.call.input as Row }
    },
    catalog: externalToolCatalog,
    parse: parseExternalOperation,
    async call(name, args, key, valid, approveSend, origin, selfRun) {
      valid()
      if (isExternalIndex(name)) {
        const query = String(args.query ?? '').toLowerCase()
        const results: Row[] = []
        type Page = { rows: readonly Row[]; before?: number | null }
        const readers: Record<ExternalIndex, (before?: number) => Promise<Page>> = {
          list_projects: async () => ({
            rows: (await host.request<{ items: Row[] }>('projects.board.list', { collection: 'active', offset: 0 })).items,
          }),
          note_search: async () => ({ rows: await host.request<Row[]>('mind.notes.list', {}) }),
          list_events: async () => ({ rows: await host.request<Row[]>('calendar.list', {}) }),
          canvas_list: async () => ({ rows: await host.request<Row[]>('mind.canvases.list', {}) }),
          list_workspaces: async () => ({ rows: (await workspaces()).filter(w => w.available !== false) }),
          list_scheduled_tasks: async (before) => {
            const page = await host.request<{ tasks: Row[]; nextBefore: number | null }>(
              'schedules.list', before === undefined ? {} : { before },
            )
            return { rows: page.tasks, before: page.nextBefore }
          },
        }
        function matchesTitle(row: Row) {
          return String(row.title ?? row.name ?? '').toLowerCase().includes(query)
        }
        let before: number | undefined
        while (results.length < 50) {
          const page = await readers[name](before)
          valid()
          for (const row of page.rows) {
            if (!matchesTitle(row)) continue
            results.push({
              id: row.id,
              ...(name === 'list_workspaces' ? { workspace_id: row.id } : {}),
              title: String(row.title ?? row.name ?? ''),
              ...(name === 'list_events' ? { date: row.date, time: row.time, end_time: row.endTime } : {}),
            })
            if (results.length === 50) break
          }
          if (page.before == null || (before !== undefined && page.before >= before)) break
          before = page.before
        }
        return results
      }
      if (!['session_list', 'session_read', 'session_send', 'session_set'].includes(name)) throw new Error()
      const id = Number(args.session_id)
      const requestId = createHash('sha256').update(key).digest('hex')
      if (name === 'session_set' && args.workspace_id !== undefined) {
        type Plan = Awaited<ReturnType<typeof sessionWorkspaceChange>>
        const params = { id, directoryId: args.workspace_id, requestId,
          ...(origin?.driverId === 'gugu' && origin.sessionNumber === id && selfRun ? { selfRun } : {}) }
        const plan = await host.request<Plan>('agent.sessions.workspace', { ...params, action: 'plan' })
        valid()
        const { result, version } = plan
        if (!result.changed || result.replayed) return result
        if (!version || !await confirm(`咕咕会话 #${id}「${plan.title ?? ""}」切换工作区 ${result.previous.workspace_name} → ${result.current.workspace_name}，下轮生效。`))
          return { error: '需要用户确认' }
        valid()
        return (await host.request<Plan>('agent.sessions.setWorkspace', { ...params, action: 'apply', confirmed: version })).result
      }
      const list = (await host.request<DesktopAgentSession[]>('agent.sessions.list', {})).filter(
        (s) => (!s.source || s.source === 'web') && !s.chatType,
      )
      const entries = list.map((s) => ({
        session_id: s.id,
        platform: 'gugu',
        workspace_id: s.workspaceId ?? 'personal',
        workspace_name: s.workspaceName ?? '个人文件',
        title: s.title,
        source: s.source ?? 'web',
        updated_at: s.updatedAt,
        execution_phase: s.executionPhase ?? (s.isRunning ? 'running' : 'idle'),
      }))
      if (name === 'session_list') return entries
      const entry = entries.find((s) => s.session_id === id)
      if (!entry) throw new Error()
      if (name === 'session_read') {
        const { windowMessages } = await import('@gugu/external-agents/server')
        const messages = await host.request<DesktopAgentMessage[]>('agent.sessions.messages', { id })
        return {
          ...entry,
          ...windowMessages(
            messages
              .filter((m) => m.role === 'user' || m.role === 'assistant')
              .map((m, i) => ({
                message_id: m.id,
                seq: i + 1,
                role: m.role,
                content: m.text,
                ...(m.agentMessage && {
                  received_from_session_id: m.agentMessage.from_session_id,
                  received_from_session_title: m.agentMessage.from_session_title,
                  received_from_agent: m.agentMessage.from_agent?.toLowerCase() ?? 'gugu',
                }),
                created_at: m.createdAt,
              })),
            args,
          ),
        }
      }
      const settings = await host.request<SessionSettings>('agent.sessions.model', {
        id,
        full: true,
        ...(name === 'session_set' && args.action === 'set' ? { requestId } : {}),
      })
      function receipt(result: SessionSettings) {
        return {
          session_id: id,
          platform: 'gugu',
          changed: result.changed === true,
          replayed: result.replayed === true,
          version: result.version,
          current: {
            model_id: result.modelId,
            reasoning_effort: result.preferences[result.modelId!] ?? 'default',
          },
          effective_from: 'next_run',
          active_run_affected: false,
        }
      }
      if (settings.replayed) return receipt(settings)
      const pinned = settings.modelId
      if (name === 'session_send') {
        if (!origin || origin.driverId === 'gugu' || !approveSend || !(await approveSend('咕咕 · ' + entry.title, String(args.message))))
          return { error: '未获授权，消息未发送' }
        valid()
        const selection = await models.resolveRunModelSelection(pinned ?? undefined)
        if (!selection) throw new Error()
        valid()
        const clientId = createHash('sha256').update(key).digest('hex').slice(0, 32)
        const result = await host.request<{ user_message_id: number; run_id: string }>('agent.sessions.startRun', {
          id,
          text: String(args.message),
          agentSource: { id: origin.sessionNumber, title: origin.sessionTitle, driver: origin.driverId === 'codex' ? 'Codex' : 'Antigravity' },
          clientId,
          model: withChatReasoning(selection.config, settings.preferences[selection.id]),
          modelId: selection.id,
          attachments: [],
          references: [],
          interactive: true,
        })
        return {
          dispatch: 'started',
          target_session_id: id,
          message_id: result.user_message_id,
          run_id: result.run_id,
        }
      }
      if (name !== 'session_set') throw new Error()
      const catalog = await models.listForChat()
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
      if (next.id === model_id && effort === before) return { changed: false }
      if (
        !(await confirm(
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
