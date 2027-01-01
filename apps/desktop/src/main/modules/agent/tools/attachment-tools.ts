import { imFailure, parseDeliveryFile, type DeliveryFile } from '@gugu/agent/tools/files/delivery-file'
import { imOutboundMediaLimits } from '@gugu/gateway/media/limits'
import { preflightImPath } from '@gugu/agent/tools/files/send-file'
import { personalLibraryPath } from '@gugu/agent/shared/library-paths'
import { createHash } from 'node:crypto'
import { sql } from 'kysely'
import { openLocalFile } from '@gugu/fs/node'
import { dataContext } from '@gugu/core/contracts'
import type { RunIdentity, ToolCall, ToolResult } from '@gugu/agent/models'
import type { ToolScope } from '@gugu/agent/tools/contracts'
import { createSqliteToolConfirmation } from '@gugu/agent-host/sqlite/confirmation'
import { workspaceFileReferenceId } from '@gugu/core/host/sessions'
import type { SqlDataRuntime } from '@gugu/core/data'
import { createImSendFileTool, type ImSendFilePort } from '@gugu/agent/tools/files/send-file'
import { createSaveAttachmentTool } from '@gugu/core/tools'
import { desktopImAttachmentDelivery } from '@gugu/core/host/im'
import { imFilePathPermission } from '@gugu/agent/scenes/im/index'
import { classifyHostFilePath } from '@gugu/agent/security/host-file-policy'
import { saveBatch, saveFailure, saveSizeIssue } from '@gugu/agent/attachments/issues'
import { MAX_DESKTOP_ATTACHMENT_BYTES } from '../attachments.js'

type AttachmentScope = 'turn' | 'session' | 'owner'

export function createDesktopAttachmentTools(options: {
  db: SqlDataRuntime['db']
  imPlatform?: keyof typeof imOutboundMediaLimits
  interactive: boolean
  allowFilePath: boolean
  groupChat: boolean
  authorizeGroupImTool: (identity: RunIdentity, name: string, signal?: AbortSignal) => Promise<boolean>
  resolveSendPath?: ImSendFilePort['resolveSendPath']
  prepareBatch: NonNullable<ImSendFilePort['prepareBatch']>
  isHostFilePath?: (path: string) => boolean
  authorizeHostFile?: (path: string, selector: unknown, scope: ToolScope, call: ToolCall, confirmation: ReturnType<typeof createSqliteToolConfirmation>) => Promise<
    { target: { path: string; identity: string; file?: DeliveryFile } } | { error: string } | Extract<ToolResult, { kind: 'waiting' }>
  >
  sendItemConfirmation?: ReturnType<typeof createSqliteToolConfirmation>
  workspaceBinding: { directory_id?: unknown } | null
  authorize: (identity: RunIdentity) => Promise<boolean>
  attachmentScope: (identity: RunIdentity, signal: AbortSignal) => Promise<AttachmentScope>
  resolveOwnedAttachment: (identity: RunIdentity, id: string, signal: AbortSignal, scope: AttachmentScope) => Promise<{
    root: string; relativePath: string; name: string; size_bytes: number
  } | null>
  hostRequest: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
  digest: (value: unknown) => string
}) {
  const { db, interactive, allowFilePath, groupChat, workspaceBinding, authorize,
    attachmentScope, resolveOwnedAttachment, hostRequest, digest } = options
  const sendPort: ImSendFilePort = {
    allowFilePath,
    async prepareBatch(paths, scope, call) {
      if (paths.length && groupChat && !await options.authorizeGroupImTool(scope.identity, imFilePathPermission, scope.signal))
        return { kind: 'completed', successful: false, mutated: false, value: { error: '当前群聊身份没有本地文件发送权限' } }
      return options.prepareBatch(paths, scope, call)
    },
    resolveSendPath: options.resolveSendPath && (async (path, identity, signal, access) => {
      if (groupChat && !await options.authorizeGroupImTool(identity, imFilePathPermission, signal))
        return { error: '当前群聊身份没有本地文件发送权限' }
      return options.resolveSendPath!(path, identity, signal, access)
    }),
    allowHostAbsolutePath: true,
    allowRemoteImage: true,
    async send({ identity, roundId, toolCallId, attachId, filePath, url, signal }, context) {
      const source = attachId ?? filePath ?? url
      if (!source || !await authorize(identity)) return { status: 'failed', message: '当前会话授权已失效，无法发送文件' }
      if (filePath && groupChat && !await options.authorizeGroupImTool(identity, imFilePathPermission, signal))
        return { status: 'failed', message: '当前群聊身份没有本地文件发送权限' }
      let hostTarget: { path: string; identity: string; file?: DeliveryFile } | undefined
      if (filePath) {
        const pathKind = classifyHostFilePath(filePath)
        if (pathKind === 'invalid') return { status: 'failed', message: '文件路径无效' }
        if (pathKind === 'host' && options.isHostFilePath?.(filePath)) {
          const libraryRef = filePath.length <= 4096
            ? await hostRequest('agent.files.libraryFileReference', { path: filePath }, signal).catch(() => null)
            : null
          signal.throwIfAborted()
          if (!(typeof libraryRef === 'string' && workspaceFileReferenceId.test(libraryRef))) {
            if (!options.authorizeHostFile || !options.sendItemConfirmation || !context)
              return { status: 'failed', message: '当前会话未启用宿主机文件访问' }
            const auth = context.access ? await context.access.check(filePath)
              : await options.authorizeHostFile(filePath, { path: filePath }, context.scope, context.call, options.sendItemConfirmation)
            if (!auth) return { status: 'failed', message: '文件目标或授权已变化，请重新发起操作' }
            if ('kind' in auth) return auth
            if ('error' in auth) return { status: 'failed', message: auth.error }
            hostTarget = auth.target
          }
        }
      }
      signal.throwIfAborted()
      let file: DeliveryFile | undefined
      if (filePath) {
        const maxBytes = options.imPlatform ? imOutboundMediaLimits[options.imPlatform] : MAX_DESKTOP_ATTACHMENT_BYTES
        const checked = await preflightImPath(signal, maxBytes, async () => {
          if (hostTarget) return hostTarget.file
          if (context?.file || context?.pathVerified === false) return context.file
          const result = await hostRequest('agent.files.sendIdentity', { path: filePath }, signal)
          if (result && typeof result === 'object' && 'path' in result && result.path === filePath && 'file' in result)
            return parseDeliveryFile(result.file)
        }, async () => {
          const prior = await desktopImAttachmentDelivery(db, identity, source, 'read', { roundId, toolCallId })
          return !prior ? null : prior.state === 'accepted' ? 'sent' : prior.state === 'rejected' ? 'failed' : 'unknown'
        })
        if ('result' in checked) return checked.result
        file = checked.file
      }
      const invocation = { roundId, toolCallId }
      const attempt = await desktopImAttachmentDelivery(db, identity, source, 'begin', invocation)
      if (!attempt) return { status: 'failed', error_code: attachId ? 'attachment_unavailable' : 'delivery_failed', message: attachId
        ? '附件不可投递，请使用当前会话已绑定消息的附件（attached），草稿（draft）不可发送'
        : '无法创建文件投递记录' }
      if (attempt.state !== 'new') return attempt.state === 'accepted' ? 'sent' : attempt.state === 'rejected' ? 'failed' : 'unknown'
      let outcome: 'accepted' | 'rejected' | 'unknown' = 'unknown'
      let reason = imFailure('platform_rejected')
      try {
        const payload = hostTarget ? { ...attempt, filePath: hostTarget.path, hostIdentity: hostTarget.identity } : attempt
        const result = await hostRequest('agent.im.sendAttachment', file ? { ...payload, fileRevision: file.revision } : payload, signal)
        if (result === 'file_changed' || result === 'delivery_failed') { reason = imFailure(result); outcome = 'rejected' }
        if (result === 'accepted' || result === 'rejected') outcome = result
      } catch { /* 已占位的请求失去结果时保留未知。 */ }
      // 回执落库中断时保留 sending 占位，单发与批量都必须报告未知。
      const receipt = await desktopImAttachmentDelivery(db, identity, source, outcome, invocation).catch(() => null)
      return receipt?.state === 'accepted' ? 'sent'
        : receipt?.state === 'rejected' ? reason
        : 'unknown'
    },
    async recover({ identity, roundId, toolCallId, attachId, filePath, url }) {
      const source = attachId ?? filePath ?? url
      if (!source || !await authorize(identity)) return 'unknown'
      if (filePath && groupChat && !await options.authorizeGroupImTool(identity, imFilePathPermission)) return 'unknown'
      const receipt = await desktopImAttachmentDelivery(db, identity, source, 'read', { roundId, toolCallId })
      return receipt?.state === 'accepted' ? 'sent' : receipt?.state === 'rejected' ? 'failed' : 'unknown'
    },
  }
  const sendFile = allowFilePath || groupChat ? createImSendFileTool(sendPort) : undefined
  const memberSendFile = groupChat ? createImSendFileTool({ ...sendPort, allowFilePath: false }) : undefined
  const saveAttachment = interactive ? createSaveAttachmentTool({
    async save(identity, input, roundId, call, signal) {
      signal.throwIfAborted()
      if (!await authorize(identity)) return saveFailure('source_unavailable')
      if (groupChat && input.space === 'workspace' && !await options.authorizeGroupImTool(identity, imFilePathPermission, signal))
        return saveFailure('target_unavailable')
      const workspaceDirectoryId = input.space === 'workspace' && workspaceBinding
        && typeof workspaceBinding.directory_id === 'string' ? workspaceBinding.directory_id : undefined
      if (input.space === 'workspace' && !workspaceDirectoryId)
        return saveFailure('target_unavailable')
      const ids = input.source === 'latest'
        ? (await sql<{ attach_id: string }>`SELECT a.attach_id FROM chat_attachments a
            JOIN agent_messages m ON m.id=a.message_id
            JOIN agent_sessions s ON s.id=m.session_id AND s.user_id=a.user_id
            WHERE a.user_id=${dataContext(identity.ownerId).ownerId.replaceAll('-', '')}
              AND s.id=${Number(identity.sessionId)} AND a.state='attached' AND (a.extra->>'viewMedia') IS NULL
            ORDER BY a.created_at DESC,a.attach_id DESC LIMIT 1`.execute(db)).rows.map(row => row.attach_id)
        : input.source === 'attach_ids' ? [...(input.attach_ids ?? [])] : [input.attach_id ?? '']
      if (!ids.length) return saveFailure('attachment_unavailable', '当前对话中没有可保存的近期附件')
      const batch = saveBatch(ids)
      let mutated = false
      for (const attachId of ids) {
        signal.throwIfAborted()
        if (!await authorize(identity)) { batch.fail(attachId, 'source_unavailable'); continue }
        const sourceScope = input.source === 'latest' ? 'session' : await attachmentScope(identity, signal)
        const attachment = await resolveOwnedAttachment(identity, attachId, signal, sourceScope)
        if (!attachment) {
          batch.fail(attachId, 'attachment_unavailable')
          continue
        }
        const sizeIssue = saveSizeIssue(attachment.size_bytes, MAX_DESKTOP_ATTACHMENT_BYTES)
        if (sizeIssue) { batch.fail(attachId, sizeIssue.code, sizeIssue.error); continue }
        const opened = await openLocalFile(attachment.root, attachment.relativePath)
        if (!opened || opened.size !== attachment.size_bytes) {
          await opened?.handle.close()
          batch.fail(attachId, 'file_unavailable')
          continue
        }
        let bytes: Buffer
        try {
          bytes = await opened.handle.readFile()
          if (bytes.length !== attachment.size_bytes) {
            batch.fail(attachId, 'file_changed')
            continue
          }
        } finally { await opened.handle.close() }
        const expectedDigest = createHash('sha256').update(bytes).digest('hex')
        const projectId = input.space === 'project' ? input.project_id : undefined
        const operationId = digest(['agent.file.save_uploaded_file', identity.ownerId, identity.sessionId,
          identity.runId, roundId, call.id, attachId, input.space, projectId, workspaceDirectoryId])
        const fingerprint = digest([attachId, input.space, projectId ?? null, workspaceDirectoryId ?? null, input.folder_path ?? null,
          attachment.name, attachment.size_bytes, expectedDigest])
        try {
          if (!await authorize(identity)) { batch.fail(attachId, 'source_unavailable'); continue }
          const result: unknown = await hostRequest('agent.files.saveAttachment', {
            operationId, fingerprint, attachId, expectedSize: attachment.size_bytes, expectedDigest,
            name: attachment.name, space: input.space, ...(projectId === undefined ? {} : { projectId }),
            ...(workspaceDirectoryId === undefined ? {} : { workspaceDirectoryId }),
            ...(input.folder_path === undefined ? {} : { folderPath: input.folder_path }),
          }, signal)
          signal.throwIfAborted()
          if (!result || typeof result !== 'object' || Array.isArray(result)
            || typeof (result as Record<string, unknown>).name !== 'string'
            || typeof (result as Record<string, unknown>).path !== 'string'
            || (result as Record<string, unknown>).size_bytes !== attachment.size_bytes) {
            batch.fail(attachId, 'save_failed')
            continue
          }
          const { replayed, ...file } = result as Record<string, unknown>
          mutated ||= replayed !== true
          const value = { ...file, ...(input.space === 'personal' ? { send_path: personalLibraryPath(String(file.path)) } : {}) }
          batch.save(attachId, input.source === 'attach_ids' ? value
            : { ...value, size: file.size_bytes, ...(replayed !== undefined ? { replayed } : {}),
              ...(input.project_id ? { project_id: input.project_id } : {}) })
        } catch {
          signal.throwIfAborted()
          batch.fail(attachId, 'save_failed')
        }
      }
      return batch.finish(input.source === 'attach_ids', mutated)
    },
  }) : undefined
  return { sendFile, memberSendFile, saveAttachment, sendImAttachment: sendPort.send }
}
