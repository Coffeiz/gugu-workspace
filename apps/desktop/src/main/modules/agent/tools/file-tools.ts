import { deliveryFile, parseDeliveryFile } from '@gugu/agent/tools/files/delivery-file'
import { downloadCandidates } from '@gugu/agent/shared/library-paths'
import type { PrepareSendBatch, ResolveSendPath } from '@gugu/agent/tools/files/send-file'
import { confirmBatch } from '@gugu/agent/tools/confirmation'
import { trashApprovalMode } from '@gugu/agent/tools/confirmation'
import { dedupeDeleteItemTargets, deleteItemInputSchema, deleteItemParameters, normalizeDeleteItemTargets } from '@gugu/agent/tools/files/delete-item'
import { isAbsolute } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import type { SqlDataRuntime } from '@gugu/core/data'
import type { RunIdentity, ToolCall, ToolResult } from '@gugu/agent/models'
import type { ToolDefinition, ToolScope } from '@gugu/agent/tools/contracts'
import type { createOwnerToolRegistry } from '@gugu/agent-host/tools/owner'
import type { desktopTrashTarget } from '@gugu/core/host/storage'
import { readDesktopTurnReferences, workspaceFileReferenceId } from '@gugu/core/host/sessions'
import { classifyHostFilePath, isLibraryLogicalPath } from '@gugu/agent/security/host-file-policy'
import { createDesktopShellTool, desktopHostAuthorization } from '@gugu/core/host/storage'
import { createSqliteToolConfirmation } from '@gugu/agent-host/sqlite/confirmation'

export async function createDesktopFileTools(options: {
  db: SqlDataRuntime['db']
  background?: import('@gugu/agent-host/sessions/shell').BackgroundShell
  interactive: boolean
  workspaceDirectoryId?: string
  authorizeTrash(identity: RunIdentity, signal: AbortSignal): Promise<boolean>
  authorizeBackgroundShell?(identity: RunIdentity, signal: AbortSignal): Promise<boolean>
  authorizeShell(identity: RunIdentity, signal: AbortSignal): Promise<boolean>
  readShellMode?: () => Promise<import('@gugu/core/host/storage').DesktopShellMode>
  authorize: (identity: RunIdentity) => Promise<boolean>
  authorizeWrite: Parameters<typeof createSqliteToolConfirmation>[1]
  hostRequest: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
  digest: (value: unknown) => string
  readDesktopShellPreferences: () => Promise<{ automaticMode: boolean; shellEnabled: boolean; dangerousEnabled: boolean }>
  resolveReferencedFile: (id: string, signal?: AbortSignal) => Promise<{ path: string } | null>
  moveShellTargetToTrash: (target: Awaited<ReturnType<typeof desktopTrashTarget>>, cwd: string, workspace: string | undefined, signal: AbortSignal) => Promise<unknown>
}) {
  const { db, interactive, authorize, authorizeWrite, hostRequest, digest,
    readDesktopShellPreferences, resolveReferencedFile, moveShellTargetToTrash } = options
  const shellConfirmation = createSqliteToolConfirmation(db, authorizeWrite, 'shell')
  const deleteItemConfirmation = createSqliteToolConfirmation(db, authorizeWrite, 'delete_item')
  /** 与 Web 端共用同一份删除参数模型；桌面只额外要求本机绝对路径。 */
  function parseDeleteItemInput(input: unknown) {
    const parsed = deleteItemInputSchema.safeParse(input)
    if (!parsed.success) return null
    const targets = dedupeDeleteItemTargets(normalizeDeleteItemTargets(parsed.data))
    if (!targets.length) return null
    if (targets.some(target => !isAbsolute(target.path) || /[\p{Cc}]/u.test(target.path))) return null
    return { input: parsed.data, targets }
  }
  const deleteItem: ToolDefinition = {
    definition: { name: 'delete_item', schema: { type: 'function', function: {
      name: 'delete_item', description: '将文件库中的文件或文件夹移入系统废纸篓，文件夹包含所有子项。单个目标用 path 与 kind，批量目标用 items 数组（每项自带 kind 与 path，最多 50 项）。使用搜索结果的本机绝对路径，普通模式执行前需确认。',
      parameters: deleteItemParameters(),
    } } },
    effect: 'write', destructive: true, requiresInteraction: true, confirmationReplay: true,
    validate(input) { const parsed = parseDeleteItemInput(input); return parsed ? { success: true, data: parsed.input } : { success: false } },
    async execute(input, scope, call) {
      const fail = (error: string) => ({ kind: 'completed' as const, successful: false, mutated: false, value: { error } })
      const parsed = parseDeleteItemInput(input)
      if (!interactive || !parsed || !await options.authorizeTrash(scope.identity, scope.signal)
        || !await authorizeWrite(db, scope.identity, scope.signal)) return fail('当前会话无权移入废纸篓')
      // 整体预校验：任一目标缺失即一项不删。
      const resolved: Array<{ kind: 'file' | 'folder'; path: string; expected: string }> = []
      for (const target of parsed.targets) {
        let value: unknown
        try {
          value = await hostRequest('agent.files.deleteItem', { kind: target.kind, path: target.path }, scope.signal)
        } catch (error) {
          scope.signal.throwIfAborted()
          if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'storage_error') throw error
          return { kind: 'completed', executed: false, successful: false, mutated: false,
            value: { error: '暂时无法核对废纸篓目标，未执行删除。', code: 'trash_target_unavailable' } }
        }
        if (typeof value !== 'string') return fail('找不到类型匹配的文件库目标')
        resolved.push({ kind: target.kind, path: target.path, expected: value })
      }
      const mode = await trashApprovalMode('delete_item', scope, async () => (await readDesktopShellPreferences()).automaticMode)
      if (mode !== 'execute') {
        const snapshot = { targetsDigest: digest(parsed.targets), versionsDigest: digest(resolved), targetIds: {} }
        const argsDigest = digest(parsed.input)
        const confirmed = await confirmBatch(deleteItemConfirmation.gate, call, scope, argsDigest, snapshot)
        if (confirmed.kind === 'waiting') return confirmed
        if (confirmed.kind === 'rejected') return fail('无法申请废纸篓操作确认')
        if (!confirmed.ok || !await db.transaction().execute(tx => deleteItemConfirmation.claim(tx, confirmed.value, scope.signal)))
          return fail('废纸篓确认已失效或目标已变化')
      }
      if (!await options.authorizeTrash(scope.identity, scope.signal) || !await authorizeWrite(db, scope.identity, scope.signal))
        return fail('当前会话无权移入废纸篓')
      scope.signal.throwIfAborted()
      const deleted: Array<{ kind: 'file' | 'folder'; path: string }> = []
      const failed: Array<{ kind: 'file' | 'folder'; path: string; error: string }> = []
      for (const item of resolved) {
        scope.signal.throwIfAborted()
        let moved: unknown
        try {
          moved = await hostRequest('agent.files.deleteItem', { kind: item.kind, path: item.path, expected: item.expected }, scope.signal)
        } catch {
          scope.signal.throwIfAborted()
          // 宿主 IPC 抛错时文件系统操作结果可能不确定，与明确的失败（moved !== true）区分开。
          return { kind: 'unknown' }
        }
        if (moved !== true) {
          failed.push({ kind: item.kind, path: item.path, error: '废纸篓目标已移动或替换' })
          continue
        }
        deleted.push({ kind: item.kind, path: item.path })
      }
      if (failed.length && !deleted.length) return fail(failed.map(item => `${item.path}：${item.error}`).join('；'))
      return { kind: 'completed', successful: failed.length === 0, mutated: deleted.length > 0, executed: true,
        value: {
          deleted_count: deleted.length, items: deleted,
          ...(failed.length ? { failed } : {}),
          ...(deleted.length === 1 && !failed.length ? { path: deleted[0]!.path, trashed: true } : {}),
        } }
    },
  }
  const presentConfirmation = createSqliteToolConfirmation(db, authorizeWrite, 'open_item')
  const sendItemConfirmation = createSqliteToolConfirmation(db, authorizeWrite, 'send_item')
  const viewMediaConfirmation = createSqliteToolConfirmation(db, authorizeWrite, 'view_media')
  const readHostAccess = async (scope: ToolScope) => {
    if (!interactive || !await authorizeWrite(db, scope.identity, scope.signal)) return null
    return readDesktopShellPreferences()
  }
  function isHostFilePath(path: string) {
    return isAbsolute(path) && !isLibraryLogicalPath(path)
  }
  async function authorizeHostFile(path: string, selector: unknown,
    scope: ToolScope,
    call: ToolCall,
    confirmation: typeof presentConfirmation, existingGrantOnly = false): Promise<
    { target: { path: string; identity: string } } | { error: string }
    | Extract<ToolResult, { kind: 'waiting' }>
  > {
    const { identity } = scope
    const pathKind = classifyHostFilePath(path)
    if (pathKind === 'invalid') return { error: '本机文件路径无效' } as const
    const access = await readHostAccess(scope)
    const grant = access && desktopHostAuthorization(access, identity, digest)
    if (!grant) return { error: '当前会话未启用宿主机文件访问（需在设置中开启 Shell 工具）' } as const
    const target = await hostTarget(path)
    if (!target) return { error: '本机文件不存在或不可访问' }
    const result = await authorizeTargets(access, grant, { path: target.path, identity: target.identity }, selector, scope, call, confirmation, existingGrantOnly)
    return result ?? { target }
  }
  async function hostTarget(path: string) {
    const actual = await realpath(path).catch(() => null)
    const info = actual && await stat(actual, { bigint: true }).catch(() => null)
    return actual && info && info.isFile()
      ? { path: actual, file: deliveryFile(info), identity: [info.dev, info.ino, info.birthtimeNs].join('.') } : null
  }
  async function authorizeTargets(access: NonNullable<Awaited<ReturnType<typeof readHostAccess>>>,
    grant: NonNullable<ReturnType<typeof desktopHostAuthorization>>, target: unknown, selector: unknown,
    scope: ToolScope, call: ToolCall, confirmation: typeof presentConfirmation, existingGrantOnly = false) {
    const { signal } = scope
    const snapshot = { targetsDigest: digest(target), versionsDigest: grant.version, targetIds: {} }
    const argsDigest = digest(selector)
    if (digest(access) !== digest(await readHostAccess(scope))) return { error: '宿主机文件权限已变化' } as const
    if (scope.resolution || !grant.permits()) {
      if (!scope.resolution && existingGrantOnly) return { error: '请先在本会话授权读取该本机文件' } as const
      const confirmed = await confirmBatch(confirmation.gate, call, scope, argsDigest, snapshot)
      if (confirmed.kind === 'waiting') return confirmed
      if (confirmed.kind === 'rejected') return { error: '无法申请宿主机文件访问授权' } as const
      if (!confirmed.ok || !await db.transaction().execute(tx => confirmation.claim(tx, confirmed.value, signal)))
        return { error: '宿主机文件确认无效或已过期' } as const
      grant.approve()
    }
  }

  const resolveSendPath: ResolveSendPath = async (path, identity, signal, access) => {
    if (!await authorize(identity)) return { error: '当前会话授权已失效' }
    const aliases = downloadCandidates(path)
    if (access && isHostFilePath(path)) {
      const checked = await access.check(path)
      if (checked) return 'error' in checked ? checked : { ...checked.target, path }
    }
    const value = await hostRequest('agent.files.sendIdentity', { path }, signal)
    signal.throwIfAborted()
    if (value && typeof value === 'object') {
      if ('ambiguous' in value) return { error: '两个下载目录有同名文件，请使用保存回执的 send_path 或完整文件库路径' }
      if ('identity' in value && typeof value.identity === 'string' && 'path' in value && typeof value.path === 'string'
        && (aliases.length ? aliases.includes(value.path) : value.path === path))
        return { path: value.path, identity: value.identity, file: parseDeliveryFile('file' in value && value.file) }
    }
    if (aliases.length) return { error: '未找到下载目录中的文件，请使用保存回执的 send_path 或完整文件库路径' }
    // 文件夹仍由卡片端口核验，恢复阶段不读取库外文件。
    return { path }
  }
  const prepareBatch: PrepareSendBatch = async (paths, scope, call) => {
    const fail = (error: string) => ({ kind: 'completed' as const, successful: false, mutated: false, value: { error } })
    const external = paths.filter(path => classifyHostFilePath(path) === 'host')
    const unavailable = { error: '当前会话未启用宿主机文件访问（需在设置中开启 Shell 工具）' }
    if (!await authorize(scope.identity)) return fail('当前会话授权已失效')
    const access = external.length ? await readHostAccess(scope) : null
    const grant = access && desktopHostAuthorization(access, scope.identity, digest)
    const targets = new Map<string, NonNullable<Awaited<ReturnType<typeof hostTarget>>>>()
    const errors = new Map<string, { error: string }>()
    for (const path of external) {
      scope.signal.throwIfAborted()
      const ref = await hostRequest('agent.files.libraryFileReference', { path }, scope.signal)
      if (typeof ref === 'string' && workspaceFileReferenceId.test(ref)) continue
      if (!grant) { errors.set(path, unavailable); continue }
      const target = await hostTarget(path)
      if (target) targets.set(path, target)
      else errors.set(path, { error: '本机文件不存在或不可访问' })
    }
    // 恢复时即使所有文件都已变成库内对象，也不能绕过原确认凭据。
    if (targets.size && access && grant) {
      // 授权绑定路径和文件身份。投递版本另行比对，移回原文件不应使已有确认失效。
      const identities = [...targets].map(([path, target]) => [path, { path: target.path, identity: target.identity }])
      const result = await authorizeTargets(access, grant, identities, call.input, scope, call, sendItemConfirmation)
      if (result) return 'error' in result ? fail(result.error) : result
    } else if (scope.resolution) return fail('文件目标或授权已变化，请重新发起操作')
    return { async check(path) {
      scope.signal.throwIfAborted()
      const target = targets.get(path)
      if (!target) return errors.get(path)
      const current = await readHostAccess(scope)
      const active = current && desktopHostAuthorization(current, scope.identity, digest)
      if (!active?.permits() || active.version !== grant?.version) return { error: '宿主机文件权限已变化' }
      if (digest(await hostTarget(path)) !== digest(target)) return { error: '本机文件已变化，请重新发起操作' }
      return { target }
    } }
  }
  const readWorkspace = options.workspaceDirectoryId === undefined ? undefined : async () => {
    const root = await hostRequest('agent.files.workspaceRoot', { directoryId: options.workspaceDirectoryId }, AbortSignal.timeout(5_000))
    return root && typeof root === 'object' && 'path' in root && typeof root.path === 'string' && isAbsolute(root.path)
      && 'identity' in root && typeof root.identity === 'string' ? { path: root.path, identity: root.identity } : null
  }
  const shell = interactive ? await createDesktopShellTool(db, shellConfirmation, digest,
    async scope => await options.authorizeShell(scope.identity, scope.signal) ? readHostAccess(scope) : null,
    readWorkspace, undefined, moveShellTargetToTrash, options.readShellMode, options.background,
    async (identity, signal) => await options.authorizeBackgroundShell?.(identity, signal) ? readDesktopShellPreferences() : null) : undefined
  const presentFile: NonNullable<Parameters<typeof createOwnerToolRegistry>[0]['presentFile']> = {
    requiresHostConfirmation: true, prepareBatch, resolveSendPath,
    async resolve(identity, selector, signal, { scope, call, batch, access }) {
      signal.throwIfAborted()
      if (!await authorize(identity)) return { error: '当前文件预览授权已失效' }
      const path = selector.item
      if (selector.kind === 'folder') {
        const value = await hostRequest('agent.files.openFolder', { path, referenceOnly: selector.reference_only === true }, signal)
        signal.throwIfAborted()
        if (!await authorize(identity)) return { error: '当前文件夹打开授权已失效' }
        return value as { file: { name: string; ext: string; referenceId: string; location: { kind: 'host_absolute'; value: string } } } | { error: string }
      }
      let referenceId: string | undefined
      const hostPath = isHostFilePath(path)
      if (hostPath) {
        const { references } = await readDesktopTurnReferences(db, identity)
        for (const ref of references.slice(0, 6)) {
          if (ref?.type !== 'file' || typeof ref.id !== 'string' || !workspaceFileReferenceId.test(ref.id)) continue
          if ((await resolveReferencedFile(ref.id, signal))?.path !== path) continue
          referenceId = ref.id
          break
        }
      }
      let external: { path: string; identity: string } | undefined
      if (batch && hostPath && !referenceId) {
        const result = await hostRequest('agent.files.libraryFileReference', { path }, signal)
        if (typeof result === 'string' && workspaceFileReferenceId.test(result)) referenceId = result
        if (!await authorize(identity)) return { error: '当前文件访问授权已失效' }
      }
      if (hostPath && !referenceId) {
        const result = batch ? await access?.check(path) : await authorizeHostFile(path, selector, scope, call, call.name === 'send_item' ? sendItemConfirmation : presentConfirmation)
        if (!result) return { error: '文件目标或授权已变化，请重新发起操作' }
        if (!('target' in result)) return result
        external = result.target
      } else if (!batch && scope.resolution) return { error: '文件目标或授权已变化，请重新发起操作' }
      const target = external ? { path: external.path, hostIdentity: external.identity }
        : { path, ...(referenceId ? { referenceId } : {}) }
      const isRelativeLibraryPath = !hostPath && !isLibraryLogicalPath(path) && path.includes('/')
      const value: unknown = await hostRequest('agent.files.present', {
        ...target,
        ...(isRelativeLibraryPath && options.workspaceDirectoryId ? { workspaceDirectoryId: options.workspaceDirectoryId } : {}),
        ...(selector.reference_only ? { referenceOnly: true } : {}),
      }, signal)
      signal.throwIfAborted()
      if (!await authorize(identity)) return { error: '当前文件预览授权已失效' }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: '文件不存在或无法预览' }
      const file = value as Record<string, unknown>
      if (typeof file.error === 'string') return { error: file.error }
      if (file.opened !== true || typeof file.name !== 'string' || typeof file.ext !== 'string')
        return { error: '文件不存在或无法预览' }
      return { file: { name: file.name, ext: file.ext,
        ...(typeof file.referenceId === 'string' ? { referenceId: file.referenceId } : {}),
        ...(typeof file.path === 'string' ? { location: { kind: 'host_absolute' as const, value: file.path } } : {}),
        surface: file.system === true ? 'system' : 'desktop' } }
    },
  }
  return { shell, deleteItem, presentFile, prepareBatch, resolveSendPath, isHostFilePath, authorizeHostFile, shellConfirmation, deleteItemConfirmation,
    presentConfirmation, sendItemConfirmation, viewMediaConfirmation }
}
