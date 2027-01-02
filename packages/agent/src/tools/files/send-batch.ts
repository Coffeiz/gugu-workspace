import { attachmentIssue } from '../../attachments/issues.js'
import type { DeliveryFile } from './delivery-file.js'
import { z } from 'zod'
import { downloadCandidates } from '../../shared/library-paths.js'
import type { RunIdentity, ToolCall, Json, ToolResult } from '../../models.js'
import type { ToolDefinition, ToolScope } from '../contracts.js'

const limit = 10
const keys = ['path', 'attach_id', 'url'] as const
type Mode = 'im' | 'cards' | 'scheduled'
type Item = Partial<Record<typeof keys[number], string>>
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const batch = (v: unknown): v is {items: Item[]} => object(v) && Object.hasOwn(v, 'items')

// 只识别系统下载目录的两种简称，不按工作目录或文件名猜测来源。
export function normalizeSendPath(path: string) {
  return downloadCandidates(path)[0] ?? path
}

export function validSendPath(path: string) {
  if (/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(path)) return false
  if (/^\/(?:personal|workspace|project)\//u.test(path)
    && (path.includes('\\') || path.slice(1).split('/').some(part => !part))) return false
  return !path.split(/[\\/]/u).some(part => part === '.' || part === '..')
}

// 预检结果只在本次执行内传递，不进入工具参数、历史或恢复回执。
export type ResolveSendPath = (path: string, identity: RunIdentity, signal: AbortSignal, access?: SendBatchAccess) =>
  Promise<{ path: string; identity?: string; file?: DeliveryFile } | { error: string }>
export interface SendBatchAccess {
  check(path: string): Promise<{ target: { path: string; identity: string; file?: DeliveryFile } } | { error: string } | undefined>
}
export type PrepareSendBatch = (paths: string[], scope: ToolScope, call: ToolCall) => Promise<SendBatchAccess | ToolResult>
export type SendItemContext = { pathVerified?: boolean; file?: DeliveryFile }
export type SendTool = Omit<ToolDefinition, 'execute'> & {
  execute(input: unknown, scope: ToolScope, call: ToolCall, access?: SendBatchAccess, item?: SendItemContext): Promise<ToolResult>
}

// 批次只组合当前宿主已声明的来源；每项仍交由原工具完成授权、持久化和投递。
export function withSendBatch(single: SendTool, mode: Mode, properties: Record<string, Json>, prepare?: PrepareSendBatch, resolvePath?: ResolveSendPath): ToolDefinition {
  const sources = keys.filter(key => properties[key])
  // 批次结构和来源权限仍整批校验。路径格式错误按项返回，不能进入预检、投递或恢复。
  const entry = z.strictObject(Object.fromEntries(sources.map(key => [key,
    (key === 'path' && !resolvePath ? z.string().transform(normalizeSendPath) : z.string()).optional()])))
    .refine(item => Object.keys(item).length === 1 && (typeof item.path === 'string' || single.validate(item).success))
  const invalidPath = (item: Item) => item.path !== undefined && !single.validate(item).success
  const schema = z.strictObject({ items: z.array(entry).min(1).max(limit) })
  const fn = single.definition.schema.function
  if (!fn || typeof fn !== 'object' || Array.isArray(fn)) throw new Error('发送工具声明无效')
  const params = fn.parameters
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('发送参数声明无效')
  const alternatives = sources.map(key => ({ required: [key] }))
  const items = { type: 'array', minItems: 1, maxItems: limit, items: {
    type: 'object', additionalProperties: false, properties, oneOf: alternatives,
  } }
  const legacy = object(params.properties) ? params.properties : {}
  const parameters = { type: 'object', additionalProperties: false, properties: { ...legacy, items },
    oneOf: [...alternatives.map(alt => ({ ...alt, not: { required: ['items'] } })), { required: ['items'], maxProperties: 1 }] }

  async function run(entries: Item[], invoke: (item: Item, context: SendItemContext) => Promise<ToolResult>, identity: RunIdentity,
    scope?: ToolScope, access?: SendBatchAccess): Promise<ToolResult> {
    const signal = scope?.signal ?? AbortSignal.timeout(10_000)
    const results: { index: number; status: string; duplicate_of?: number; message?: string; error_code?: string }[] = []
    const seen = new Map<string, number>()
    // 同批失败原因仅供宿主确认命中旧失败收据时展示，绝不用于跳过授权或阻止下一项。
    const failures = new Map<string, { message: string; error_code?: string }>()
    const files: unknown[] = []
    const cards = new Map<string, unknown>()
    let mutated = false
    for (const [offset, item] of entries.entries()) {
      scope?.signal.throwIfAborted()
      const index = offset + 1
      if (invalidPath(item)) {
        results.push({ index, status: 'failed', error_code:'invalid_path', message: '文件路径格式无效，请使用完整文件库路径，例如 /personal/download/示例.pdf' })
        continue
      }
      await scope?.assertCurrentRun?.()
      let resolved: Awaited<ReturnType<ResolveSendPath>> | undefined
      if (item.path && resolvePath) {
        try { resolved = await resolvePath(item.path, identity, signal, access) }
        catch {
          signal.throwIfAborted()
          results.push({ index, status: scope ? 'failed' : 'unknown', message: '无法核对文件身份' })
          continue
        }
      }
      if (resolved && 'error' in resolved) {
        results.push({ index, status: scope ? 'failed' : 'unknown', ...(scope ? { error_code:'file_unavailable' } : {}), message: resolved.error })
        continue
      }
      const source = resolved ? { path: resolved.path } : item
      const [key, raw] = Object.entries(source)[0]!
      const fingerprint = resolved?.identity ? JSON.stringify(['file', resolved.identity])
        : JSON.stringify([key, key === 'url' || mode === 'scheduled' ? raw?.trim() : raw])
      const prior = seen.get(fingerprint)
      if (prior) {
        results.push({ index, status: 'duplicate', duplicate_of: prior })
        continue
      }
      signal.throwIfAborted()
      // 同一来源保留首次失败原因。只有平台明确拒绝时才跨别名复用失败，预检失败不影响其他路径。
      const sourceKey = JSON.stringify([key, raw])
      const failure = failures.get(sourceKey) ?? failures.get(fingerprint)
      if (failure) {
        results.push({ index, status: 'failed', ...failure })
        continue
      }
      let result: ToolResult
      try {
        result = await invoke(source, { pathVerified: resolved && !!resolved.identity, file: resolved?.file })
      } catch {
        scope?.signal.throwIfAborted()
        // 发送端异常时可能已被平台接受，不能标成可安全重试。
        if (mode === 'im') seen.set(fingerprint, index)
        results.push({ index, status: mode === 'im' ? 'unknown' : 'failed' })
        continue
      }
      if (result.kind === 'waiting') return result
      // 明确失败不占位。未知结果仍阻止换一种路径再次投递。
      if (result.kind !== 'completed' || result.successful) seen.set(fingerprint, index)
      if (result.kind !== 'completed') {
        results.push({ index, status: 'unknown' })
        continue
      }
      mutated ||= result.mutated
      if (!result.successful) {
        const detail = object(result.value) ? result.value.message ?? result.value.error : undefined
        const code = object(result.value) ? result.value.error_code ?? result.value.code : undefined
        const failure = typeof detail === 'string' ? { message: detail, ...(typeof code === 'string' ? { error_code: code } : {}) } : undefined
        if (mode === 'im' && failure) failures.set(code === 'platform_rejected' ? fingerprint : sourceKey, failure)
        results.push({ index, status: 'failed', ...failure })
        continue
      }
      if (mode === 'scheduled') files.push(result.artifact)
      if (mode === 'cards' && object(result.artifact) && Array.isArray(result.artifact.cards)) {
        for (const card of result.artifact.cards) if (object(card) && typeof card.referenceId === 'string' && (card.kind === 'file' || card.kind === 'folder'))
          cards.set(card.kind + ':' + card.referenceId, card)
      }
      results.push({ index, status: mode === 'scheduled' ? 'prepared' : 'sent' })
    }
    const count = mode === 'cards' ? cards.size : results.filter(r => r.status === 'sent' || r.status === 'prepared').length
    const unknown = results.some(r => r.status === 'unknown')
    const failed = results.some(r => r.status === 'failed')
    const status = unknown || failed ? count ? 'partial' : unknown ? 'unknown' : 'failed' : mode === 'scheduled' ? 'prepared' : 'sent'
    return { kind: 'completed', successful: count > 0, mutated: mutated || unknown,
      value: { delivery_status: status, count, results,
        ...(unknown || failed ? { next_action: '报告各项状态，不要重发整批或结果未知项。仅在修正原因后重试明确失败项。' } : {}) },
      ...(files.length ? { artifact: { kind: 'prepared_files', files } } : {}),
      ...(cards.size ? { artifact: { kind: 'object_cards', cards: [...cards.values()] } } : {}) }
  }

  return { ...single, strictArrayFields: ['items'],
    definition: { ...single.definition, schema: { ...single.definition.schema, function: { ...fn, parameters,
      description: String(fn.description) + ' 多项用 items（1 至 10 项），每项一个来源，不混用顶层字段。按序处理，同批仅对已成功或结果未知的项去重，失败项逐项报错。' } } },
    validate: input => batch(input) ? schema.safeParse(input) : single.validate(input),
    ...(single.effectForInput ? { effectForInput: (input: unknown) => batch(input)
      ? input.items.some(item => !invalidPath(item) && single.effectForInput!(item) === 'write') ? 'write' : 'read'
      : single.effectForInput!(input) } : {}),
    async execute(input, scope, call) {
      scope.signal.throwIfAborted()
      const entries = batch(input) ? schema.parse(input).items : undefined
      if (!entries && resolvePath && object(input) && typeof input.path === 'string'
        && downloadCandidates(input.path).length && single.validate(input).success) {
        const target = await resolvePath(input.path, scope.identity, scope.signal)
        if ('error' in target) return { kind: 'completed', successful: false, mutated: false,
          value: { delivery_status: 'failed', count: 0, ...attachmentIssue('file_unavailable', target.error), error_code:'file_unavailable', message: target.error } }
        return single.execute({ ...input, path: target.path }, scope, call, undefined, { pathVerified: !!target.identity, file: target.file })
      }
      const paths = entries ? entries.flatMap(item => item.path && !invalidPath(item) ? [item.path] : [])
        : mode === 'cards' && object(input) && Array.isArray(input.path) && single.validate(input).success
          ? input.path.filter((path): path is string => typeof path === 'string') : undefined
      const access = paths && prepare ? await prepare([...new Set(paths)], scope, call) : undefined
      if (access && 'kind' in access) return access
      if (!entries && paths && resolvePath && object(input)) {
        // 兼容旧版卡片路径数组，维持整组失败和卡片回执契约。
        const unique = new Map<string, string>()
        for (const path of paths) {
          const target = await resolvePath(path, scope.identity, scope.signal, access)
          if ('error' in target) return { kind: 'completed', successful: false, mutated: false, value: attachmentIssue('file_unavailable', target.error) }
          const key = target.identity ? 'file:' + target.identity : 'path:' + target.path
          if (!unique.has(key)) unique.set(key, target.path)
        }
        return single.execute({ ...input, path: [...unique.values()] }, scope, call, access)
      }
      if (!entries) return single.execute(input, scope, call, access)
      return run(entries, (item, context) => single.execute(mode === 'cards' ? { path: [item.path] } : item, scope, call, access, context), scope.identity, scope, access)
    },
    ...(single.reconcile ? { async reconcile(input, identity, call) {
      if (batch(input)) return run(schema.parse(input).items, item => single.reconcile!(item, identity, call), identity)
      if (resolvePath && object(input) && typeof input.path === 'string' && downloadCandidates(input.path).length) {
        const target = await resolvePath(input.path, identity, AbortSignal.timeout(10_000))
        if ('error' in target) return { kind: 'unknown' }
        return single.reconcile!({ ...input, path: target.path }, identity, call)
      }
      return single.reconcile!(input, identity, call)
    } } : {}),
  }
}
