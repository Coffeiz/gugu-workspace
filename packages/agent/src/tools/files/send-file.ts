import { attachmentIssue } from '../../attachments/issues.js'
import { checkDeliveryFile, imFailure, type DeliveryFile } from './delivery-file.js'
import { withSendBatch, normalizeSendPath, validSendPath, type ResolveSendPath, type PrepareSendBatch, type SendBatchAccess, type SendTool, type SendItemContext } from './send-batch.js'
export { withSendBatch, normalizeSendPath, validSendPath, type ResolveSendPath, type PrepareSendBatch, type SendBatchAccess, type SendTool, type SendItemContext } from './send-batch.js'
import { z } from 'zod'
import type { RunIdentity, ToolResult } from '../../models.js'
import type { ToolDefinition } from '../contracts.js'
import { downloadSendFileImage, type RemoteSendFileImage } from './send-file-image.js'

const sourceKeys = ['path', 'attach_id', 'url'] as const
type Source = { key: 'path'; value: string } | { key: 'attach_id'; value: string }
type Artifact = { name: string; ext: string; size_bytes: number } & ({ file_path: string } | { attach_id: string })
type RemoteImagePort = {
  open: Parameters<typeof downloadSendFileImage>[1]
  stage(ownerId: string, image: RemoteSendFileImage, name: string, signal: AbortSignal):
    Promise<{ attach_id: string; img_width: number | null; img_height: number | null } | { error: string }>
}

const input = z.object({
  path: z.string().trim().transform(normalizeSendPath).pipe(z.string().min(1).max(4096).regex(/^\/(personal|project|workspace)\/[^\\\p{Cc}]+$/u).refine(validSendPath)).optional(),
  attach_id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,128}$/u).optional(),
  url: z.string().trim().min(1).max(4096).optional(),
  title: z.string().max(4096).optional(), source_type: z.enum(sourceKeys).optional(),
}).strict().refine(args => {
  const provided = sourceKeys.filter(key => args[key] !== undefined)
  return provided.length === 1 && (!args.source_type || args.source_type === provided[0])
})

/** 工具准备属主的附件卡片，发送由采用同一任务租约的结果渠道负责。 */
export function createScheduledSendFileTool(resolve: (identity: RunIdentity, source: Source, signal: AbortSignal) =>
  Promise<Artifact | { error: string; candidates?: unknown }>, remote: RemoteImagePort, archiveFolder?: (identity: RunIdentity, path: string, signal: AbortSignal) =>
  Promise<Artifact | { error: string }>): ToolDefinition {
  const folderInput = z.strictObject({ kind: z.literal('folder'), path: z.string().min(1).max(4096) })
  const single: ToolDefinition = {
    definition: { name: 'send_item', schema: { type: 'function', function: {
      name: 'send_item', description: '用户要求发送文件时，按文件库沙盒绝对路径、已有聊天附件或公网图片 URL 准备本轮投递。' + (archiveFolder ? '文件夹使用 kind=folder 和沙盒绝对路径，打包为 ZIP 随本轮发送。' : ''),
      parameters: { type: 'object', additionalProperties: false, properties: {
        path: { type: 'string', description: '文件的沙盒绝对路径，例如 /personal/报告.pdf' }, attach_id: { type: 'string' }, url: { type: 'string' },
        ...(archiveFolder ? { kind: { type: 'string', enum: ['folder'] } } : {}),
        title: { type: 'string' }, source_type: { type: 'string', enum: [...sourceKeys] },
      }, oneOf: sourceKeys.map(key => ({ required: [key] })) },
    } } },
    effect: 'read',
    effectForInput: args => (archiveFolder && folderInput.safeParse(args).success) || input.parse(args).url !== undefined ? 'write' : 'read',
    validate: args => archiveFolder ? z.union([input, folderInput]).safeParse(args) : input.safeParse(args),
    async execute(args, scope) {
      const folder = folderInput.safeParse(args)
      if (archiveFolder && folder.success) {
        const artifact = await archiveFolder(scope.identity, folder.data.path, scope.signal)
        if ('error' in artifact) return { kind: 'completed', successful: false, mutated: false, value: { ...artifact, ...attachmentIssue('file_unavailable', artifact.error) } }
        return { kind: 'completed', successful: true, mutated: true,
          value: { ok: true, message: '已将文件夹打包为 ZIP，附件随本轮结果投递。' }, artifact }
      }
      const { path, attach_id, url, title } = input.parse(args)
      const label = [...(title ?? '').trim()].slice(0, 80).join('')
      const value = { ok: true, message: '已准备好附件，将随本轮结果尝试投递，是否送达以后续回执为准。' }
      if (url !== undefined) {
        const image = await downloadSendFileImage(url, remote.open, scope.signal)
        if ('error' in image) return { kind: 'completed', successful: false, mutated: false, value: attachmentIssue('media_unavailable', image.error) }
        const name = label || '图片'
        const staged = await remote.stage(scope.identity.ownerId, image, name, scope.signal)
        if ('error' in staged) return { kind: 'completed', successful: false, mutated: false, value: attachmentIssue('media_unavailable', staged.error) }
        const { attach_id: attachId, img_width: width, img_height: height } = staged
        return { kind: 'completed', successful: true, mutated: true, value, artifact: {
          attach_id: attachId, name, ext: image.ext, size_bytes: image.bytes.length, kind: 'image',
          img_width: width, img_height: height,
        } }
      }
      const source: Source = path !== undefined ? { key: 'path', value: path } : { key: 'attach_id', value: attach_id! }
      const artifact = await resolve(scope.identity, source, scope.signal)
      scope.signal.throwIfAborted()
      if ('error' in artifact) return { kind: 'completed', successful: false, mutated: false, value: { ...artifact, ...attachmentIssue(attach_id ? 'attachment_unavailable' : 'file_unavailable', artifact.error) } }
      const suffix = artifact.ext ? `.${artifact.ext}` : ''
      const name = suffix && label.toLowerCase().endsWith(suffix.toLowerCase()) ? label.slice(0, -suffix.length).trimEnd() : label
      return { kind: 'completed', successful: true, mutated: false, artifact: { ...artifact, name: name || artifact.name },
        value }
    },
  }
  return withSendBatch(single, 'scheduled', {
    path: { type: 'string', description: '文件库文件绝对路径' },
    attach_id: { type: 'string' }, url: { type: 'string', description: '公网图片直链' },
  })
}

export interface ImSendFileInput { identity: RunIdentity; roundId: string; toolCallId: string; attachId?: string; filePath?: string; url?: string }
export type ImSendFileStatus = 'sent' | 'failed' | 'unknown'
export type ImSendFileOutcome =
  | ImSendFileStatus
  | { status: 'failed'; message: string; error_code?: string }
  | Extract<ToolResult, { kind: 'waiting' }>
/** 在投递占位前检查已授权路径。文件后来被移走也不能把已接受或未决投递降为可重试失败。 */
export async function preflightImPath(signal: AbortSignal, maxBytes: number, inspect: () => Promise<DeliveryFile | undefined>,
  receipt: () => Promise<ImSendFileStatus | null>): Promise<{ file: DeliveryFile } | { result: ImSendFileOutcome }> {
  signal.throwIfAborted()
  try {
    const file = await inspect()
    signal.throwIfAborted()
    if (file) {
      const invalid = checkDeliveryFile(file, maxBytes)
      return invalid ? { result: invalid } : { file }
    }
    const prior = await receipt()
    signal.throwIfAborted()
    return { result: prior === 'sent' || prior === 'unknown' ? prior : imFailure('file_unavailable') }
  } catch {
    signal.throwIfAborted()
    return { result: 'unknown' }
  }
}

export interface ImSendFilePort {
  readonly prepareBatch?: PrepareSendBatch
  readonly resolveSendPath?: ResolveSendPath
  /** 附件和文件路径由 Host 逐次核对授权。 */
  readonly allowFilePath?: boolean
  readonly allowHostAbsolutePath?: boolean
  readonly allowRemoteImage?: boolean
  send(input: ImSendFileInput & { signal: AbortSignal }, context?: SendItemContext & { scope: import('../contracts.js').ToolScope; call: import('../../models.js').ToolCall; access?: SendBatchAccess }): Promise<ImSendFileOutcome>
  recover(input: ImSendFileInput): Promise<ImSendFileOutcome>
}
const output = (result: ImSendFileOutcome): ToolResult => {
  if (typeof result === 'object') {
    if ('kind' in result) return result
    const code = result.error_code ?? 'delivery_failed'
    return { kind: 'completed', successful: false, mutated: false, value: {
      delivery_status: 'failed', count: 0, message: result.message, error_code: code, code, error: result.message,
      next_action: '请核对来源和投递限制，修正原因后再发送。',
    } }
  }
  if (result === 'failed') return output({ status:'failed', message:'文件未能发送' })
  return result === 'unknown' ? { kind: 'unknown' }
    : { kind: 'completed', successful: true, mutated: true,
      value: { delivery_status: 'sent', count: 1, message: '平台已接受文件发送' } }
}

/** 由宿主声明可投递的来源，并在实际发送前再次校验。 */
export function createImSendFileTool(port:ImSendFilePort):ToolDefinition {
  const attach = z.string().min(1).max(256).refine(value => !/[\x00-\x1f\x7f]/u.test(value))
  const normalizedPath = z.string().transform(normalizeSendPath).pipe(z.string().max(2048).regex(port.allowHostAbsolutePath
    ? /^(?:\/|[a-z]:[\\/])[^\x00-\x1f\x7f]+$/iu
    : /^\/(personal|project|workspace)\/[^\x00-\x1f\x7f\\]+$/u).refine(validSendPath))
  const path = port.resolveSendPath ? z.string().refine(value => normalizedPath.safeParse(value).success) : normalizedPath
  const schema = z.strictObject({
    attach_id: attach.optional(),
    ...(port.allowRemoteImage ? { url: z.string().trim().min(1).max(4096).regex(/^https?:\/\//iu).optional() } : {}),
    ...(port.allowFilePath ? { path: path.optional() } : {}),
  }).refine(value => Object.values(value).filter(item => item !== undefined).length === 1)
  const args = (raw: unknown) => {
    const value = schema.parse(raw)
    if (typeof value.url === 'string') return { url: value.url }
    if (typeof value.path === 'string') return { filePath: value.path }
    return { attachId: value.attach_id }
  }
  const properties = {
    ...(port.allowRemoteImage ? { url: { type: 'string', description: '仅填 HTTP(S) 公网图片直链。PDF、本地路径、file:// 均不支持。' } } : {}),
    ...(port.allowFilePath ? {
      path: { type: 'string', description: '优先用保存回执的 send_path 或完整路径，如 /personal/download/示例.pdf。下载/ 和 download/ 是个人下载简称，有歧义时必须用完整路径。'
        + (port.allowHostAbsolutePath ? '也可用已授权本机绝对路径。' : '') },
    } : {}),
    attach_id: { type: 'string', minLength: 1, maxLength: 256, description: '当前会话已授权附件的 ID，从近期附件结果中获取。' },
  }
  const keys = Object.keys(properties)
  const single: SendTool = { definition: { name: 'send_item', schema: { type: 'function', function: {
    name: 'send_item', description: '仅在用户明确要求时发送已授权内容。每次新调用都会独立投递，结果未知时不要自行重发。'
      + (port.allowFilePath ? '本地文件路径填 path。' : '当前会话不接受直接读取文件库路径，请使用本群已授权的附件 ID。'),
    parameters: { type: 'object', properties, additionalProperties: false,
      ...(keys.length > 1 ? { oneOf: keys.map(key => ({ required: [key] })) } : { required: keys }) },
  } } }, effect: 'write',
    ...(port.allowHostAbsolutePath ? { requiresInteraction: true, confirmationReplay: true } : {}),
    validate:input=>schema.safeParse(input),
    async execute(input,scope,call,access,item){scope.signal.throwIfAborted();return output(await port.send({identity:scope.identity,roundId:scope.roundId,toolCallId:call.id,...args(input),signal:scope.signal},{scope,call,access,...item}))},
    async reconcile(input,identity,call){return output(await port.recover({identity,roundId:identity.roundId,toolCallId:call.id,...args(input)}))},
  }
  return withSendBatch(single, 'im', properties, port.allowFilePath ? port.prepareBatch : undefined, port.allowFilePath ? port.resolveSendPath : undefined)
}
