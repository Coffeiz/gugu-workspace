import { downloadCandidates } from '@gugu/agent/shared/library-paths'
import { normalizeSendPath, validSendPath } from '@gugu/agent/tools/files/send-file'
import { parseDesktopTrashCommand } from '../runtime/desktop-shell-trash.js'
import { shellOperationDescription } from '@gugu/agent/shell-activity'
import { toolNames } from '@gugu/agent/sessions/tool-labels'
import { dedupeDeleteItemTargets, deleteItemInputSchema, describeDeleteItemTargets, normalizeDeleteItemTargets } from '@gugu/agent/tools/files/delete-item'
import { isAbsolute } from 'node:path'
import { nowUtc } from '../data/codec.js'
import { services } from '../data/repositories.js'
import { describeClientDeleteTargets } from '../clients/agent-tools.js'
import { CoreError, dataContext } from '../contracts/index.js'
import type { Database } from '../data/schema.js'
import type { PendingInteraction, RunIdentity } from '@gugu/agent/models'
import { canvasConfirmationLabels } from '../mind/agent-canvas-tools.js'
import { describeCalendarDeleteTargets } from '../calendar/agent-tools.js'
import { describeScheduledTaskDeleteTargets } from '../tasks/agent-tools.js'
import { describeProjectDeleteTargets } from '@gugu/agent/tools/projects/delete-project'
import type { AgentPromptSpec } from '@gugu/agent/interactions/prompt-description'

import type { Transaction } from 'kysely'
import type { ConfirmationClaimReference, createConfirmationGate } from '@gugu/agent/tools/confirmation'

export type DesktopConfirmationAction = 'image_search' | 'generate_image' | 'delete_scheduled_task' | 'delete_event' | 'delete_client' | 'delete_skill' | 'delete_knowledge' | 'organize_mail' | 'unpin_message' | 'agent_set' | 'session_interact' | 'remove_mcp_server' | 'update_mcp_server' | 'add_mcp_server' | 'call_mcp_tool' | 'shell' | 'background_task' | 'open_item' | 'send_item' | 'delete_item' | 'delete_project' | 'view_media' | 'send_email' | 'note_delete' | keyof typeof canvasConfirmationLabels
export type DescribeConfirmationTarget = (tx: Transaction<Database>, identity: RunIdentity, input: unknown,
    snapshot: { targetsDigest: string; versionsDigest: string }) => Promise<string | Pick<AgentPromptSpec, 'body' | 'context'>>

export interface DesktopConfirmationGate {
  gate: ReturnType<typeof createConfirmationGate>
  claim(tx: Transaction<Database>, ref: ConfirmationClaimReference, signal: AbortSignal): Promise<boolean>
}

/** 存储端口已在同一事务中核对发起者、工具、目标摘要和时效。这里只读取业务对象。 */
export async function describeDesktopConfirmation(tx: Transaction<Database>, identity: RunIdentity,
  request: PendingInteraction, action: DesktopConfirmationAction,
  snapshot: { targetsDigest: string; versionsDigest: string }, describeTarget?: DescribeConfirmationTarget): Promise<AgentPromptSpec> {
  const owner = (scope: RunIdentity) => dataContext(scope.ownerId).ownerId.replaceAll('-', '')
  const input = request.toolCall.input
  let summary: string
  let context: AgentPromptSpec['context'] = {}
  if (action === 'note_delete') {
    const nodeId = (input as { node_id?: unknown } | null)?.node_id
    if (typeof nodeId === 'number' && Number.isSafeInteger(nodeId) && nodeId > 0) {
      const row = await tx.selectFrom('mind_nodes')
        .select(['id', 'title', 'content_plain'])
        .where('user_id', '=', owner(identity))
        .where('id', '=', nodeId)
        .where('deleted_at', 'is', null)
        .executeTakeFirst()
      const raw = (row?.title?.trim() || row?.content_plain?.trim()?.split('\n')[0] || '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim()
      const label = Array.from(raw).slice(0, 60).join('') || `未命名笔记 #${nodeId}`
      summary = `将删除笔记：${label}，共 1 篇，此操作可恢复`
    } else {
      summary = '将删除笔记（目标未能解析，请重新指定）'
    }
  } else if (action === 'background_task') {
    if (!input || typeof input !== 'object' || !('task_id' in input) || typeof input.task_id !== 'string')
      throw new CoreError('invalid_request', '后台任务无效')
    summary = '停止后台任务及其所有子进程：' + input.task_id
  } else if (action === 'shell') {
    if (!input || typeof input !== 'object' || !('command' in input) || typeof input.command !== 'string')
      throw new CoreError('invalid_request', 'Shell 命令无效')
    const command = input.command.trim()
    const workdir = 'workdir' in input && typeof input.workdir === 'string' && input.workdir !== '.' ? input.workdir : undefined
    const trash = parseDesktopTrashCommand(command)
    const label = toolNames['zh-CN'].shell
    const description = shellOperationDescription(input)
    const action = trash.kind === 'trash'
      ? `${label}，将以下目标移入系统废纸篓：\n${trash.paths.join('\n')}`
      : `${label}`
    const executionScope = snapshot.targetsDigest.startsWith('host:')
      ? '执行范围：宿主机。确认后此会话可在未来 30 分钟复用宿主机授权。'
      : snapshot.targetsDigest.startsWith('sandbox:')
        ? '执行范围：隔离环境。本次确认仅适用于当前命令，网络仍受隔离策略限制。'
        : undefined
    summary = [action, executionScope, workdir ? `工作目录：${workdir}` : '工作目录：当前会话工作区', `命令：${command}`,
      description && `操作说明：${description}`].filter(Boolean).join('\n')
  } else if (action === 'call_mcp_tool') {
    summary = `调用 MCP 工具「${request.toolCall.name}」`
  } else if (action === 'view_media') {
    if (!input || typeof input !== 'object' || !('path' in input) || typeof input.path !== 'string' || !isAbsolute(input.path))
      throw new CoreError('invalid_request', '本机媒体路径无效')
    summary = `读取本机媒体并用于当前任务：${input.path}\n允许此会话在未来 30 分钟访问宿主机文件。`
  } else if (action === 'send_item' && input && typeof input === 'object'
    && ('items' in input || ('path' in input && Array.isArray(input.path)))) {
    let items: unknown = 'items' in input ? input.items : input.path
    if (typeof items === 'string') {
      try { items = JSON.parse(items) } catch { throw new CoreError('invalid_request', '发送清单无效') }
    }
    if (!Array.isArray(items) || !items.length || items.length > 10)
      throw new CoreError('invalid_request', '发送清单无效')
    const lines = items.map((item: unknown, index) => {
      const path = typeof item === 'string' ? item
        : item && typeof item === 'object' && 'path' in item ? item.path : undefined
      if (typeof path === 'string') {
        const normalized = normalizeSendPath(path)
        const candidates = downloadCandidates(path)
        const display = candidates.length ? candidates.map(value => JSON.stringify(value)).join(' 或 ') + '（同名不同文件时跳过）' : JSON.stringify(path)
        return `${index + 1}. ${(isAbsolute(normalized) || normalized.startsWith('/')) && validSendPath(normalized)
          ? display : '路径无效，跳过'}`
      }
      if (item && typeof item === 'object' && ('attach_id' in item || 'url' in item))
        return `${index + 1}. ${'attach_id' in item ? '会话附件' : '公网图片'}`
      throw new CoreError('invalid_request', '发送清单无效')
    })
    // 客户端保留完整清单，群聊投递由网关统一生成脱敏摘要。
    summary = `批量发送 ${lines.length} 项：\n${lines.join('\n')}\n允许此会话在未来 30 分钟访问宿主机文件。`
  } else if (action === 'open_item' || action === 'send_item') {
    const target = input && typeof input === 'object'
      ? ('item' in input ? input.item : 'path' in input ? input.path : undefined) : undefined
    if (typeof target !== 'string' || !isAbsolute(target))
      throw new CoreError('invalid_request', '本机文件路径无效')
    const actionLabel = action === 'send_item' ? '发送引用' : input && typeof input === 'object'
      && 'reference_only' in input && input.reference_only === true ? '引用' : '打开'
    summary = `${actionLabel}本机文件：${target}\n允许此会话在未来 30 分钟打开本机文件。`
  } else if (action === 'delete_item') {
    if (!input || typeof input !== 'object')
      throw new CoreError('invalid_request', '废纸篓目标无效')
    const parsed = deleteItemInputSchema.safeParse(input)
    if (!parsed.success) throw new CoreError('invalid_request', '废纸篓目标无效')
    summary = `将以下目标移入系统废纸篓：\n${describeDeleteItemTargets(dedupeDeleteItemTargets(normalizeDeleteItemTargets(parsed.data)), '系统废纸篓')}`
  } else if (action === 'delete_project') {
    const input = request.toolCall.input
    const projects = services(tx, owner(identity), 'sqlite', nowUtc).projects
    const ids: number[] = []
    if (input && typeof input === 'object' && Array.isArray((input as { project_ids?: unknown }).project_ids)) {
      for (const id of (input as { project_ids: unknown[] }).project_ids)
        if (typeof id === 'number' && Number.isSafeInteger(id)) ids.push(id)
    } else if (input && typeof input === 'object' && typeof (input as { project_id?: unknown }).project_id === 'number')
      ids.push((input as { project_id: number }).project_id)
    const rows = []
    for (const id of ids) {
      const project = await projects.get(id)
      if (project) rows.push(project)
    }
    if (!rows.length && input && typeof input === 'object' && typeof (input as { project?: unknown }).project === 'string') {
      const found = await projects.findByName((input as { project: string }).project)
      // 与 resolveProject 选择顺序保持一致：优先未归档项目，避免描述与实际执行目标不一致。
      const active = found.filter(project => !project.archived)
      rows.push(...(active.length ? active : found).slice(0, 1))
    }
    summary = rows.length ? describeProjectDeleteTargets(rows) : '删除项目（目标未能解析，请重新指定）'
  } else if (action === 'delete_event') {
    summary = await describeCalendarDeleteTargets({ db: tx, backend: 'sqlite' }, identity.ownerId, input, snapshot)
  } else if (action === 'delete_client') {
    summary = await describeClientDeleteTargets(services(tx, owner(identity), 'sqlite', nowUtc), input, snapshot)
  } else if (action === 'organize_mail') {
    const item = input as { target: 'trash' | 'archive' | 'read' | 'unread'; uid: number; account: string }
    const label = { trash: '移入垃圾箱', archive: '归档', read: '标为已读', unread: '标为未读' }[item.target]
    summary = `${label} · 邮箱 ${item.account} · 邮件 UID ${item.uid}`
  } else if (action === 'unpin_message' || action === 'agent_set' || action === 'session_interact') {
    if (!describeTarget) throw new CoreError('conflict', '会话确认不可用')
    const description = await describeTarget(tx, identity, input, snapshot)
    summary = typeof description === 'string' ? description : description.body
  } else if (action === 'delete_skill') {
    if (!describeTarget) throw new CoreError('conflict', '文件技能删除确认不可用')
    summary = await describeTarget(tx, identity, input, snapshot).then(value => typeof value === 'string' ? value : value.body)
  } else if (action === 'image_search' || action === 'generate_image' || action === 'delete_knowledge' || action === 'remove_mcp_server' || action === 'update_mcp_server' || action === 'add_mcp_server') {
    if (!describeTarget) throw new CoreError('conflict', '目标确认不可用')
    summary = await describeTarget(tx, identity, input, snapshot).then(value => typeof value === 'string' ? value : value.body)
  } else if (action === 'delete_scheduled_task') {
    summary = await describeScheduledTaskDeleteTargets(tx, owner(identity), input, snapshot)
  } else if (action === 'send_email') {
    if (!describeTarget) throw new CoreError('conflict', '邮件发送确认不可用')
    const description = await describeTarget(tx, identity, input, snapshot)
    summary = typeof description === 'string' ? description : description.body
    if (typeof description !== 'string') context = description.context
  } else {
    summary = canvasConfirmationLabels[action]
  }
  return { kind: 'confirm', title: action === 'send_email' ? '请确认发送邮件' : '请确认操作', body: summary, context, options: [
    { id: 'confirm', label: action === 'send_email' ? '确认发送' : action === 'agent_set' ? '确认修改' : '确认', actionType: 'confirm' },
    { id: 'cancel', label: '取消', actionType: 'cancel' },
  ], expiresMinutes: 5 }
}
