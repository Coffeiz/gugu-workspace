import { resolveProject } from '@gugu/agent/tools/projects/selector'
import { externalIndexPage, indexPageInfo, parseExternalDetail, parseExternalIndex, parseExternalOperation } from '@gugu/agent/tools/meta/external'
import type { SessionDirectoryEntry, SessionReadInput, SessionDirectoryPort } from '@gugu/agent/tools/sessions/directory'
import { CoreError, dataContext } from '@gugu/core/contracts'
import type { SqlDataRuntime } from '@gugu/core/host/worker-data'
import { agentProjectDetail, listAgentProjects } from '@gugu/core/host/worker-projects'
import { createAgentMindReader } from '@gugu/core/host/worker-mind'
import { externalCanvasNote } from '@gugu/core/host/worker-mind'
import { createSqlMindCanvasReader } from '@gugu/core/host/worker-mind'
import { createAgentCalendarReader } from '@gugu/core/host/worker-calendar'
import { createKyselyCalendarAgentReadPort } from '@gugu/core/host/worker-calendar'
import { createHostScheduledTaskQueries, createKyselyScheduledTaskReader, projectScheduledTaskForAgent } from '@gugu/core/tasks/list'
import { sessionQueries } from '@gugu/agent-store/sessions/session-tools'
import { createSqliteAgentExecutionPhaseReader } from '@gugu/core/sessions/desktop'

function publicSession(row: SessionDirectoryEntry) {
  const { session_id, title, updated_at, execution_phase, workspace_id } = row
  return { session_id, title, platform: 'gugu', source: 'web', updated_at, execution_phase, workspace_id, ...(row.status === 'failed' && {status: row.status}), queued_count: row.queued_count }
}

// 仅接受宿主绑定的 owner。业务读取器负责排序和隔离，字段白名单在跨进程之前执行。
export async function readExternalTool(core: SqlDataRuntime, ownerId: string,
  { name, args }: Record<string, unknown>, signal: AbortSignal) {
  signal.throwIfAborted()
  const { db, backend } = core
  if (backend !== 'sqlite') throw new CoreError('invalid_request', '外部工具仅支持桌面端')
  switch (name) {
    case 'get_project': {
      const input = parseExternalDetail(name, args)
      const project = await core.transaction(dataContext(ownerId), data => resolveProject(data, input), { signal })
      if ('error' in project || project.archived) return { error: '项目不存在或不可访问' }
      return { ...agentProjectDetail(project), version: project.version }
    }
    case 'note_get': {
      const { node_id } = parseExternalDetail(name, args)
      const result = await createAgentMindReader(db, backend).get(ownerId, node_id, signal, 'external')
      if (!result.node || result.node.kind !== 'note') return { error: '笔记不存在或不可访问' }
      const { title, version, content_md } = result.node
      return { node: { node_id, title, version, content_md } }
    }
    case 'canvas_get_note': {
      const { canvas_id, node_id } = externalCanvasNote.parse(args)
      return await createSqlMindCanvasReader(db, backend).getCanvasNote(ownerId, canvas_id, node_id)
        ?? { error: '画布便签不存在或不可访问' }
    }
    case 'canvas_get': {
      const input = parseExternalDetail(name, args)
      return createSqlMindCanvasReader(db, backend).getAgentCanvas(ownerId, input, signal, 'external')
    }
    case 'get_scheduled_task': {
      const { task_id } = parseExternalDetail(name, args)
      const [row] = await createKyselyScheduledTaskReader(db, backend)(ownerId, null, signal, task_id)
      if (!row || row.id !== task_id || row.event_id !== null) return { error: '任务不存在或不可访问' }
      const { id, name: title, when, schedule_kind, cron, interval_minutes, start_at, end_at,
        schedule_status, enabled, last_run_at, execution_mode } = projectScheduledTaskForAgent(row,
          { workspaceSupported: false, filesystemAuthorizationEnabled: false })
      return { id, name: title, when, schedule_kind, cron, interval_minutes, start_at, end_at,
        schedule_status, enabled, last_run_at, last_run_failed: row.last_run_failed, execution_mode }
    }
    case 'list_projects': {
      const { status, query = '', offset = 0, limit = 50 } = parseExternalIndex(name, args)
      const rows = await listAgentProjects(core, ownerId, { status, archived: false }, signal)
      const page = externalIndexPage(rows.filter(row => row.name.toLowerCase().includes(query.toLowerCase())), offset, limit)
      return { ...page, items: page.items.map(({ id, name, status, stages_done, stages_total }) => ({ id, name, status, stages_done, stages_total })) }
    }
    case 'note_search': {
      const { query = '', offset = 0, limit = 50 } = parseExternalIndex(name, args)
      const rows = await createAgentMindReader(db, backend).titles(ownerId, query, limit + 1, signal, offset)
      return { ...indexPageInfo(offset, limit, { fetched: rows.length }), matches: rows.slice(0, limit).map(row => ({ node_id: Number(row.id), title: row.title })) }
    }
    case 'list_events': {
      const { query, offset = 0, limit = 50, from, to, type } = parseExternalIndex(name, args)
      const list = createAgentCalendarReader(createKyselyCalendarAgentReadPort(db, backend))
      const rows = await list(ownerId, { titleQuery: query, limit: offset + limit + 1, from, to, type, skipReminders: true }, signal)
      return { ...indexPageInfo(offset, limit, { fetched: rows.length - offset }),
        items: rows.slice(offset, offset + limit).map(({ id, title, date, time, end_time }) => ({ id, title, date, time, end_time })) }
    }
    case 'canvas_list': {
      const { query, offset = 0, limit = 50 } = parseExternalIndex(name, args)
      const page = await createSqlMindCanvasReader(db, backend).listAgentCanvases(ownerId, { query, limit, offset, signal })
      return { ...indexPageInfo(offset, limit, { total: page.total }), canvases: page.canvases.map(({ canvas_id, title }) => ({ canvas_id, title })) }
    }
    case 'list_scheduled_tasks': {
      const { query = '', offset = 0, limit = 50 } = parseExternalIndex(name, args)
      const { queries } = createHostScheduledTaskQueries(core,
        () => ({ workspaceSupported: false, filesystemAuthorizationEnabled: false }))
      const rows = await queries.agent(ownerId, signal)
      const page = externalIndexPage(rows.filter(row => row.name.toLowerCase().includes(query.toLowerCase())), offset, limit)
      return { ...page, items: page.items.map(({ id, name, when, schedule_status }) => ({ id, name, when, schedule_status })) }
    }
    case 'session_target':
    case 'agent_read':
    case 'agent_list': {
      const reader = sessionQueries(db, backend, createSqliteAgentExecutionPhaseReader(db), true)
      // 写入前用同一可见性约束定位目标。此操作不在对外工具目录中。
      if (name === 'session_target') {
        if (typeof args !== 'number' || !Number.isSafeInteger(args) || args < 1)
          throw new CoreError('invalid_request', '目标会话无效')
        const target = await reader.lookup(ownerId, args, signal)
        return target && publicSession(target)
      }
      const scan=name==='agent_list'&&args&&typeof args==='object'&&'scan' in args?args.scan:undefined
      const input = parseExternalOperation(name, scan===undefined?args:Object.fromEntries(Object.entries(args as object).filter(([key])=>key!=='scan')))
      if (name === 'agent_list') {
        const rows = await reader.list({ ownerId }, {...input,...(typeof scan==='number'&&Number.isSafeInteger(scan)&&scan>0&&scan<=100000?{limit:scan}:{})} as Parameters<SessionDirectoryPort['list']>[1], signal)
        return rows.map(publicSession)
      }
      const result = await reader.read({ ownerId }, input as SessionReadInput, signal)
      if (!result) return { error: '会话不存在或不可访问' }
      if ('error' in result) return result
      const { session_id, title, execution_phase, messages, has_more, snapshot, tools, items, next_cursor } = result
      return { session_id, title, platform: 'gugu', source: 'web', execution_phase, messages, has_more, ...(items && { items, next_cursor }), ...(snapshot&&{snapshot}),...(tools&&{tools}) }
    }
    default: throw new CoreError('invalid_request', '不支持的只读工具')
  }
}
