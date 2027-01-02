import * as runParents from '@gugu/agent-store/subagent/sqlite-parents'
import * as sessionParents from '@gugu/core/sessions/subagent-parent'
import { createCurrentTurnImageReferences } from '@gugu/agent/attachments/current-turn'
import { readTransferFiles } from '@gugu/core/host/sessions'
import { adapterFor } from '@gugu/model-gateway/providers'
import { openLocalFile } from '@gugu/fs/node'
import { desktopImGroupRunEvent } from '@gugu/core/host/im'
import { desktopScheduleImConnection, desktopSchedulePrivateBinding } from '@gugu/core/host/tasks'
import { sessionAutomatic } from '@gugu/core/host/sessions'
import { loadSqliteAgentRunSecret } from './secret.js'
import type { AgentObservationPort } from '@gugu/agent/observation'
import type { CanonicalRunContext, RunCheckpoint, RunIdentity, InteractionResolution } from '@gugu/agent/models'
import { desktopFileReferenceKey, droppedFileReferenceId, readDesktopTurnReferences, workspaceFileReferenceId } from '@gugu/core/host/sessions'
import { createKyselyPreferenceDocumentStore } from '@gugu/core/host/preferences'
import { CoreError, DEFAULT_LLM_CONTEXT_TOKENS, DEFAULT_LLM_OUTPUT_TOKENS } from '@gugu/core/contracts'
import type { Kysely } from 'kysely'
import { manageDesktopSessionShellMode } from '@gugu/core/host/sessions'
import { readAgentSessionContext } from '@gugu/core/agent-sessions'
import { createSubagentDeliveryStore } from '@gugu/agent-store/subagent/registration'
import { flushBackgroundWaits, readBackgroundWakeCandidates, readNextBackgroundWaitDeadline } from '@gugu/agent-store/subagent/ports'
import { createAgentInbox } from '@gugu/agent-store/subagent/inbox'
import { createSubagentService } from '@gugu/agent/subagent/service'
import { createSqliteAgentRunLeasePort } from '@gugu/agent-store/run/sqlite/store'
import { createSqliteAgentRunStore } from './store.js'
import { createSqliteAgentRunCoordination } from '@gugu/agent-store/run/sqlite/coordination'
import { createDesktopContinuationStore } from '@gugu/agent-store/run/sqlite/continuation'
import type { DelegatedAgentLaunch } from '@gugu/agent/subagent/contracts'
import type { ProviderConfig } from '@gugu/model-gateway/providers'
import { createDesktopAppearanceService } from '@gugu/core/host/preferences'
import { createDesktopRunModelTransport } from '@gugu/core/desktop/model-transport'
import { createNodeProviderTransport, desktopTransportOptions, type ProxyEndpoint } from '@gugu/model-gateway/providers/transport/node'
import { createWebSearchTool } from '@gugu/core/tools'
import { createSearcherReferenceSearch, createSearcherReferenceShell } from '@gugu/agent/subagent/searcher/references'
import { createHttpGetTool } from '@gugu/agent/tools/web/index'
import { createAgentHttpGetPort } from '@gugu/agent/tools/web/http-get'
import { createAgentWebEgress } from '@gugu/agent/tools/web/streamed-http-get'
import { createSubagentServiceTools } from '@gugu/agent-store/subagent/tools'
import type { Database } from '@gugu/core/data'
import { dirname, isAbsolute } from 'node:path'
import { createDesktopShellTool } from '@gugu/core/host/storage'
import { createSqliteToolConfirmation, describeSqliteDelegatedConfirmation } from './confirmation.js'
import { readDroppedFileExcerpt } from '@gugu/core/host/storage'
import { createDesktopAgentShellTool } from '@gugu/agent/tools/shell/index'
import { createToolRegistry } from '@gugu/agent/tools/registry'
import type { CanonicalContextPorts } from '@gugu/agent/ports'
import { randomUUID } from 'node:crypto'
import { connectProviderHarness } from '@gugu/agent/providers/index'
import { createDelegatedAgentHarness, delegatedTerminalOutcome } from '@gugu/agent/subagent/runner'
import { searcherPreset } from '@gugu/agent/subagent/searcher/context'
import { createSqliteInteractionActivator } from '@gugu/agent-store/interaction/activate'
import { createAgentInteractionDescription } from '@gugu/agent/interactions/prompt-description'
import { describeSqliteMcpCredential } from './interaction-credential.js'
import { ProviderStreamSanitizer, stripThinking } from '@gugu/model-gateway/providers'
import { ProviderError, providerErrorMessage } from '@gugu/model-gateway/providers'
import { consumeSqliteInteraction } from './interaction-consume.js'
import { AgentRunError } from '@gugu/agent/models'
import { settleCancelledSqliteSubagentWait, settleStoppedSqliteAgentRun } from './recovery.js'
import { listActiveSqliteAgentRuns } from '@gugu/agent-store/run/sqlite/admission'
import type { SqlDataRuntime } from '@gugu/core/data'
import type { createAgentWorkspaceQueries } from '@gugu/core/workspaces'
import type { desktopTrashTarget } from '@gugu/core/host/storage'

export function createDesktopSubagentRuntime(options: {
  validateTransferImage(bytes: Buffer, signal: AbortSignal): Promise<boolean>
  compactionInstruction: () => string
  runLog: (secret: string) => ReturnType<typeof import('@gugu/log').createAgentLog>
  db: SqlDataRuntime['db']
  ownerId: string
  databasePath: string
  signal: AbortSignal
  running: Map<number, { runId: string; cancel(): Promise<unknown>; done: Promise<void> }>
  runTasks: Set<Promise<void>>
  scheduleSubagentWake: (parent: RunIdentity) => void
  agentWorkspaces: ReturnType<typeof createAgentWorkspaceQueries>
  digest: (value: unknown) => string
  runModel: (sessionId: number, runId: string) => Promise<string | null>
  hostRequest: (method: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>
  reflectionModelIdentity: (config: ProviderConfig) => string
  scheduledAgentProxy: (url: URL, signal?: AbortSignal) => Promise<ProxyEndpoint | undefined>
  authorizeCloudModel: Parameters<typeof createDesktopRunModelTransport>[3]
  configuredAgentTools: (names: readonly string[], signal?: AbortSignal) => Promise<string[]>
  moveShellTargetToTrash: (target: Awaited<ReturnType<typeof desktopTrashTarget>>, cwd: string, workspace: string | undefined, signal: AbortSignal) => Promise<unknown>
  resolveReferencedFile: (id: string, signal?: AbortSignal) => Promise<{ path: string; fileIdentity: string } | null>
  readDesktopShellPreferences: () => Promise<{ automaticMode: boolean; shellEnabled: boolean; dangerousEnabled: boolean }>
  observation: AgentObservationPort | undefined
  unavailable: () => Promise<never>
  notify: (sessionId: number, runId: string, interactionChanged?: true) => void
}) {
  const { db, ownerId, databasePath, signal, running, runTasks, scheduleSubagentWake, agentWorkspaces,
    digest, runModel, hostRequest, reflectionModelIdentity, scheduledAgentProxy, authorizeCloudModel, configuredAgentTools,
    moveShellTargetToTrash, resolveReferencedFile, readDesktopShellPreferences, observation, unavailable, notify } = options
  let subagents: ReturnType<typeof createSubagentService> | undefined
  let childScan: Promise<void> | undefined
  let childScanRequested = false
  const interactionExpirations = new Map<string, ReturnType<typeof setTimeout>>()

  function scheduleAdmittedRuns(secret: string) {
    if (signal.aborted) return
    childScanRequested = true
    if (childScan) return
    childScan = Promise.resolve().then(async () => {
      while (childScanRequested && !signal.aborted) {
        childScanRequested = false
        for (const { identity } of await listActiveSqliteAgentRuns(db, ownerId, 'subagent'))
          await dispatchAdmittedChild(secret, identity)
      }
    }).finally(() => {
      if (childScan) runTasks.delete(childScan)
      childScan = undefined
      if (childScanRequested) scheduleAdmittedRuns(secret)
    })
    runTasks.add(childScan)
    void childScan.catch(() => {})
  }

  async function searcherFileReferences(parent: RunIdentity, selected: readonly string[]) {
    if (parent.ownerId !== ownerId || !selected.length) return []
    const { references, inherited } = await readDesktopTurnReferences(db, parent)
    if (inherited) return []
    const allowed = new Set(selected)
    return references.flatMap(reference => {
      if (!reference || reference.type !== 'file' || typeof reference.id !== 'string' || typeof reference.label !== 'string'
        || (!workspaceFileReferenceId.test(reference.id) && !droppedFileReferenceId.test(reference.id))) return []
      const ref = desktopFileReferenceKey(reference.id)
      return [ref].filter(key => allowed.has(key))
        .map(key => ({ id: reference.id as string, ref, key, label: reference.label as string }))
    })
  }

  // 子任务可能在父运行结束后启动，始终使用原运行的发言事件复核，不能沿用群内最近一次授权。
  async function groupParentAllowed(parent: RunIdentity, name: string, signal?: AbortSignal, reader = db) {
    const receipt = await desktopImGroupRunEvent(reader, parent) ?? await desktopImGroupRunEvent(reader, parent, 'completed')
    return !!receipt && await hostRequest('agent.im.authorizeGroupTool', { ...receipt, name }, signal) === true
  }

  async function parentWorkspace(parent: RunIdentity, reader = db) {
    const { rows: [session] } = await sessionParents.parentWorkspace(reader, parent)
    if (!session) throw new CoreError('not_found', '父会话不存在')
    const binding = readAgentSessionContext(session.session_context, 'sqlite').workspace_binding
    const directoryId = binding && typeof binding === 'object' && 'directory_id' in binding ? binding.directory_id : undefined
    const workspace = typeof directoryId === 'string' ? await agentWorkspaces.get(parent.ownerId, directoryId) : null
    return { directoryId: typeof directoryId === 'string' ? directoryId : null, available: Boolean(workspace),
      fingerprint: digest([directoryId ?? null, workspace?.workspace_id ?? null, workspace?.directory_name ?? null]) }
  }

  function desktopSubagents(secret: string) {
    if (subagents) return subagents
    const { store, cancellation } = desktopChildRunPorts(secret)
    const deliveries = createSubagentDeliveryStore(db, secret, undefined, 'sqlite')
    const inbox = createAgentInbox(db, secret, { onMessageCommitted: scheduleSubagentWake })
    subagents = createSubagentService({
      deliveries, childCheckpoints: store, inbox,
      async schedule() { scheduleAdmittedRuns(secret) },
      async requestCancellation(identity) {
        await cancellation.request(identity)
        const active = running.get(Number(identity.sessionId))
        if (active?.runId === identity.runId) await active.cancel()
        scheduleAdmittedRuns(secret)
      },
      async parentBinding(identity) {
        if (identity.ownerId !== ownerId) return null
        const { rows: [session] } = await runParents.admittedParent(db, identity)
        if (!session || (session.chat_type === 'group' && !await groupParentAllowed(identity, 'agent_inspect'))) return null
        const checkpoint = await store.read(identity)
        if (!checkpoint?.context) return null
        const { rows: [runModel] } = await runParents.savedModel(db, identity)
        return { agentId: 'builtin:main', modelIdentity: checkpoint.context.modelIdentity,
          ...(runModel?.model_id ? { modelId: runModel.model_id } : {}),
          workspaceFingerprint: (await parentWorkspace(identity)).fingerprint }
      },
      async authorizeResources(identity, refs) {
        if (identity.ownerId !== ownerId) return false
        const authorized = new Set((await searcherFileReferences(identity, refs)).map(item => item.key))
        return refs.every(ref => authorized.has(ref))
      },
    })
    return subagents
  }

  let childRunPorts: ReturnType<typeof createDesktopChildRunPorts> | undefined
  function desktopChildRunPorts(secret: string) {
    return childRunPorts ??= createDesktopChildRunPorts(secret)
  }

  function createDesktopChildRunPorts(secret: string) {
    const store = createDesktopChildRunStore(secret)
    const leases = createSqliteAgentRunLeasePort(db)
    const { cancellation } = createSqliteAgentRunCoordination(db, store)
    return { store, leases, cancellation }
  }

  function createDesktopChildRunStore(secret: string, persistPrivateContext?: ReturnType<typeof createDesktopContinuationStore>['persist']) {
    return createSqliteAgentRunStore<CanonicalRunContext>(db, secret, {
      trackSubagentExecution: true,
      persistPrivateContext,
      onSubagentDeliveryCommitted(parent) {
        scheduleSubagentWake(parent)
        scheduleAdmittedRuns(secret)
      },
      // 子运行只在自己的加密 checkpoint 中保留对话，不写主聊天历史。
      async writeHistory() {},
    })
  }

  async function prepareAdmittedChild(secret: string, launch: DelegatedAgentLaunch, signal: AbortSignal) {
    const { leases, cancellation } = desktopChildRunPorts(secret)
    const continuation = createDesktopContinuationStore(db, secret)
    const store = createDesktopChildRunStore(secret, continuation.persist)
    const { identity, parent, modelIdentity } = launch
    if (!parent || identity.ownerId !== ownerId) throw new CoreError('conflict', '子运行身份无效')
    if ((await store.read(parent))?.context?.modelIdentity !== modelIdentity)
      throw new CoreError('conflict', '父会话模型绑定已失效')
    const workspaceCurrent = async (reader = db) => launch.workspaceFingerprint === undefined || launch.workspaceFingerprint === (await parentWorkspace(parent, reader)).fingerprint
    if (!await workspaceCurrent()) throw new CoreError('conflict', '父工作区绑定已变化')
    const modelId = await runModel(Number(parent.sessionId), parent.runId)
    const config = await hostRequest('agent.memory.resolveReflectionModel', { modelIdentity, modelId }, signal) as ProviderConfig | null
    if (!config || reflectionModelIdentity(config) !== modelIdentity)
      throw new CoreError('conflict', 'Searcher 模型绑定已失效')
    const preferences = await createDesktopAppearanceService(createKyselyPreferenceDocumentStore(db, 'sqlite')).get(ownerId)
    const resolveProxy = preferences.useSystemProxy ? scheduledAgentProxy : undefined
    const egress = createAgentWebEgress((signal, useProxy) => {
      signal.throwIfAborted()
      return createNodeProviderTransport(desktopTransportOptions(false, resolveProxy, useProxy))
    })
    const webSearch = createWebSearchTool(config, { ...egress, digest })
    const resourceRefs = launch.input.resourceRefs ?? []
    const fileTools = resourceRefs.length ? [createSearcherReferenceSearch(async signal => {
      signal.throwIfAborted()
      return (await searcherFileReferences(parent, resourceRefs)).map(({ ref, label }) => ({ ref, label }))
    })] : []
    const storage = { db, root: dirname(databasePath), backend: 'sqlite' as const }
    const definitions = [createHttpGetTool(createAgentHttpGetPort(egress)), ...(webSearch ? [webSearch] : []), ...fileTools,
      ...createSubagentServiceTools(desktopSubagents(secret), 'child', false, {
        ...storage,
        async readFiles(candidate, items, abort) {
          if (!matches(candidate) || parentIm || !await workspaceCurrent()) throw new Error('附件来源未授权')
          const files = await readTransferFiles(items, async path => {
            if (!sharedRoot || resourceRefs.length || !await authorizedChildShell(db, candidate, abort)
              || !(await readDesktopShellPreferences()).shellEnabled) return null
            const root = await readRoot(abort)
            if (root?.identity !== sharedRoot.identity || root.path !== sharedRoot.path) return null
            const relative = !directory && path.startsWith('/personal/') ? path.slice(10) : path
            return isAbsolute(relative) ? null : openLocalFile(root.path, relative)
          }, abort, { ...storage, parent, identity: candidate, validateImage: options.validateTransferImage })
          if (!await workspaceCurrent()) throw new Error('工作区已变化')
          return files
        },
      })]
    const matches = (candidate: RunIdentity) => candidate.ownerId === identity.ownerId
      && candidate.sessionId === identity.sessionId && candidate.runId === identity.runId
    const readParentIm = async (tx: Kysely<Database>) => {
      const { rows: [binding] } = await sessionParents.imBinding(tx, parent)
      return binding
    }
    const parentIm = await readParentIm(db)
    if (!parentIm) {
      const { rows } = await sessionParents.groupSession(db, parent)
      if (rows.length) throw new CoreError('conflict', '群聊绑定已失效')
    }
    if (parentIm?.chat_type === 'group' && !await groupParentAllowed(parent, 'agent_message', signal))
      throw new CoreError('conflict', '群聊子运行授权已失效')
    const parentShellAuthorized = async (tx: Kysely<Database>, signal: AbortSignal) => {
      const current = await readParentIm(tx)
      if (!parentIm) return !current
      if (!current || current.platform !== parentIm.platform || current.connection_id !== parentIm.connection_id) return false
      if (current.chat_type !== parentIm.chat_type) return false
      if (current.chat_type === 'group') return groupParentAllowed(parent, 'shell', signal, tx)
      const target = desktopSchedulePrivateBinding.safeParse(
        await hostRequest('agent.schedules.im.privateTarget', { platform: current.platform }, signal),
      )
      return target.success && target.data.platform === current.platform && target.data.recipient === target.data.boundUserId
        && desktopScheduleImConnection(target.data) === current.connection_id
    }
    const authorizedChildShell = async (tx: Kysely<Database>, candidate: RunIdentity, signal: AbortSignal) => {
      signal.throwIfAborted()
      if (!matches(candidate) || !await workspaceCurrent(tx) || !(await configuredAgentTools(['shell'], signal)).length) return false
      // 父 Run 正常结束后，未交付的后台子任务仍由自己的租约执行。
      const result = await runParents.authorizedShell(tx, ownerId, identity, parent)
      signal.throwIfAborted()
      return result.rows.length === 1 && await parentShellAuthorized(tx, signal)
    }
    const { directoryId: directory, available } = await parentWorkspace(parent)
    const readShellMode = () => manageDesktopSessionShellMode(db, parent.ownerId, Number(parent.sessionId))
    const readRoot = async (requestSignal: AbortSignal) => {
      if ((directory && !available) || !await workspaceCurrent()) return null
      const root = await hostRequest('agent.files.workspaceRoot', { directoryId: directory ?? 'personal' }, requestSignal)
      return root && typeof root === 'object' && 'path' in root && typeof root.path === 'string' && isAbsolute(root.path)
        && 'identity' in root && typeof root.identity === 'string' ? { path: root.path, identity: root.identity } : null
    }
    const sharedRoot = !resourceRefs.length ? await readRoot(signal).catch(() => null) : null
    const enabledShell = !resourceRefs.length && (!directory || sharedRoot)
      ? await createDesktopShellTool(db, createSqliteToolConfirmation(db, authorizedChildShell, "shell"), digest,
        async scope => {
          if (!await authorizedChildShell(db, scope.identity, scope.signal)) return null
          const prefs = await readDesktopShellPreferences()
          return { ...prefs, automaticMode: await sessionAutomatic(db, 'sqlite', parent.ownerId,
            Number(parent.sessionId), prefs.automaticMode, parent.runId) }
        },
        sharedRoot ? async () => {
          const current = await readRoot(AbortSignal.timeout(5_000))
          return current?.identity === sharedRoot.identity && current.path === sharedRoot.path ? current : null
        } : undefined, parent, moveShellTargetToTrash, readShellMode) : undefined
    const referenceShell = resourceRefs.length ? createSearcherReferenceShell(async (ref, scope, maxOutputChars) => {
      if (!await authorizedChildShell(db, scope.identity, scope.signal) || !(await readDesktopShellPreferences()).shellEnabled)
        return { kind: "completed", successful: false, executed: false, mutated: false, value: { error: "Shell 权限已失效" } }
      const reference = (await searcherFileReferences(parent, resourceRefs)).find(item => item.ref === ref)
      const selected = reference ? await resolveReferencedFile(reference.id, scope.signal) : null
      const file = selected ? await readDroppedFileExcerpt(selected.path, selected.fileIdentity, scope.signal) : null
      if (!file) return { kind: "completed", successful: false, executed: false, mutated: false,
        value: { error: "文件引用不存在或无权访问" } }
      if (file.text === null) return { kind: "completed", successful: false, executed: false, mutated: false,
        value: { error: "该文件没有可读取的正文" } }
      return { kind: "completed", successful: true, executed: true, mutated: false,
        value: { stdout: file.text.slice(0, maxOutputChars), name: file.name, truncated: file.text.length > maxOutputChars } }
    }) : undefined
    const shell = referenceShell ?? enabledShell ?? createDesktopAgentShellTool(async () => ({
      kind: "completed", successful: false, executed: false, mutated: false,
      value: { error: "当前工作区或 Shell 隔离环境不可用" },
    }), "按父会话权限执行 Shell。")
    const tools = createToolRegistry({
      tools: definitions, confirmationGatedDestructiveTools: [shell],
      authorize: async (candidate, name) => matches(candidate) && await workspaceCurrent()
        && (parentIm?.chat_type !== 'group' || await groupParentAllowed(parent, 'agent_message', signal))
        && (await configuredAgentTools([name])).length === 1,
    })
    const accessScopeHash = digest([identity, modelIdentity, ...(launch.workspaceFingerprint === undefined ? [] : [launch.workspaceFingerprint])])
    const context: CanonicalContextPorts = {
      digest, nextId: randomUUID,
      async load(candidate) {
        if (!matches(candidate)) throw new CoreError('conflict', '子运行身份无效')
        const available = await tools.capabilities(candidate)
        return { modelIdentity, accessScopeHash, contextWindow: typeof config.context_tokens === 'number' ? config.context_tokens : DEFAULT_LLM_CONTEXT_TOKENS,
          input: { ...candidate, fixedPrefix: [], history: [] },
          capabilities: { tools: available, toolNames: available.map(tool => tool.name) } }
      },
      preparation: { async buildRag() { return { tail: [] } } },
      references: createCurrentTurnImageReferences(async (candidate, id, abort) => {
        if (!matches(candidate) || !await workspaceCurrent()
          || !(config.capability_overrides?.image ?? config.image ?? adapterFor(config).capabilities(config).image)) return null
        const [file] = await readTransferFiles([{ attach_id: id }], async () => null, abort, { ...storage, identity: candidate, validateImage: options.validateTransferImage })
        return file?.kind === 'image' ? { bytes: Buffer.from(file.data, 'base64'), mime: file.mime } : null
      }).codec,
      async prepareRequest() { return { prefix: [], dynamicTail: [] } },
      currentRequest: () => null, stageContinuation: unavailable, async releaseContinuations() {},
      compaction: { summarize: unavailable },
      finalization: { async complete() {} }, diagnoseCompactionFailure() {},
    }
    const connected = connectProviderHarness(context, {
      continuationStore: continuation.store,
      async resolve(candidate) {
        if (!matches(candidate)) throw new CoreError('conflict', '子运行身份无效')
        return { config, modelIdentity, accessScopeHash, systemPrompt: '' }
      },
      transportFactory: createDesktopRunModelTransport(config, modelId ?? undefined, resolveProxy, authorizeCloudModel),
    })
    const agentLog = options.runLog(secret)
    const harness = createDelegatedAgentHarness(searcherPreset, launch, {
      summary: { provider: connected.provider, maxOutputTokens: config.max_tokens ?? DEFAULT_LLM_OUTPUT_TOKENS,
        instruction: options.compactionInstruction() },
      context: connected.context,
      executor: { authorize: unavailable, executor: { execute: unavailable } },
        runtime: { store, leases, observation, cancellation: {
          ...cancellation,
          async isRequested(candidate) {
            return await cancellation.isRequested(parent) || await cancellation.isRequested(candidate)
          },
        }, provider: connected.provider, tools: tools.tools,
        interactions: createSqliteInteractionActivator(db, createAgentInteractionDescription({
          confirmation: describeSqliteDelegatedConfirmation, credential: describeSqliteMcpCredential, authorization: unavailable,
        })), clock: { now: () => new Date().toISOString() },
        sanitizeText: stripThinking, createStreamSanitizer: () => new ProviderStreamSanitizer(),
        presentError: error => error instanceof ProviderError ? { code: error.code, text: providerErrorMessage(error) }
          : { code: 'agent_failed', text: '子任务生成失败' },
        presentToolResult: async value => value, async publish(event) {
          notify(Number(parent.sessionId), parent.runId,
            event.type === 'interaction_required' || event.type === 'interaction_resolved' ? true : undefined)
        }, log: agentLog.log, diagnose: agentLog.diagnose },
    })
    return { harness, async close() { await connected.provider.close() } }
  }

  async function dispatchAdmittedChild(secret: string, identity: RunIdentity) {
    const sessionId = Number(identity.sessionId)
    if (signal.aborted || running.has(sessionId)) return
    const { rows: [origin] } = await runParents.deliveryParent(db, identity, sessionId)
    if (!origin || running.has(sessionId)) return
    const parent = { ownerId: identity.ownerId, sessionId: origin.parent_session_id, runId: origin.parent_run_id }
    const deliveries = createSubagentDeliveryStore(db, secret, undefined, 'sqlite')
    const { store, cancellation } = desktopChildRunPorts(secret)
    const checkpoint = await store.read(identity)
    let resolution: InteractionResolution | undefined
    if (checkpoint?.status === 'waiting' && checkpoint.pending && !await cancellation.isRequested(identity)) {
      const pending = checkpoint.pending
      const prompt = await deliveries.interactionPrompt(identity, pending.id)
      if (prompt?.status === 'resolved') {
        resolution = (await consumeSqliteInteraction(db, identity, prompt.id, null, '')).resolution ?? undefined
        if (!resolution) return
      } else if (prompt?.status === 'active' && Date.parse(String(prompt.expires_at)) > Date.now()) {
        if (!interactionExpirations.has(identity.runId)) {
          const timer = setTimeout(() => {
            interactionExpirations.delete(identity.runId)
            scheduleAdmittedRuns(secret)
          }, Math.max(1, Date.parse(String(prompt.expires_at)) - Date.now()))
          timer.unref()
          interactionExpirations.set(identity.runId, timer)
        }
        return
      } else {
        resolution = { status: prompt ? 'expired' : 'aborted', interactionId: pending.id,
          receiptId: `desktop-interaction-closed:${pending.id}`, value: null }
      }
    }
    clearTimeout(interactionExpirations.get(identity.runId))
    interactionExpirations.delete(identity.runId)
    if (running.has(sessionId)) return
    let waiting = false
    const done = Promise.resolve().then(async () => {
      const launch = await deliveries.readLaunch(parent, identity.runId)
      if (!launch) return
      try {
        const stored = checkpoint && delegatedTerminalOutcome(checkpoint)
        if (stored) {
          if (await deliveries.complete(parent, identity.runId, stored)) scheduleSubagentWake(parent)
          return
        }
        const runtime = await prepareAdmittedChild(secret, { ...launch, identity, parent }, AbortSignal.timeout(20_000))
        try {
          const stream = checkpoint ? runtime.harness.resume(identity, resolution) : runtime.harness.start(identity)
          for (;;) {
            const next = await stream.next()
            if (next.done) {
              waiting = next.value.status === 'waiting'
              break
            }
          }
        } finally { await runtime.close() }
      } catch (error) {
        if (error instanceof AgentRunError && ['conflict', 'lease_lost', 'persistence_unknown'].includes(error.code)) {
          await settleStoppedSqliteAgentRun(db, databasePath, identity, parent, error)
          scheduleSubagentWake(parent)
          notify(Number(parent.sessionId), parent.runId)
          return
        }
        const result = await cancellation.isRequested(identity) ? { status: 'cancelled', reasonCode: 'cancelled' } as const
          : { status: 'failed', reasonCode: 'subagent_execution_failed' } as const
        if (await deliveries.complete(parent, identity.runId, result)) scheduleSubagentWake(parent)
      }
    }).finally(() => {
      if (running.get(sessionId)?.runId === identity.runId) running.delete(sessionId)
      runTasks.delete(done)
      if (waiting) scheduleAdmittedRuns(secret)
    })
    running.set(sessionId, { runId: identity.runId, done, async cancel() {
      if (signal.aborted && (await store.read(identity))?.status === 'waiting') return
      await cancellation.request(identity)
      await cancellation.notify(identity)
    } })
    runTasks.add(done)
    void done.catch(() => {})
  }

  return {
    desktopSubagents, scheduleAdmittedRuns, dispatchAdmittedChild,
    async cancelChildren(identity: RunIdentity) { await subagents?.cancelChildren(identity) },
    clearInteractionTimers() {
      for (const timer of interactionExpirations.values()) clearTimeout(timer)
      interactionExpirations.clear()
    },
  }
}

/** 子代理交付后唤醒父运行：会话被用户的新一轮消息占用时退避重试，等待中的父运行不能就此搁置。 */
const SUBAGENT_WAKE_RETRY_MS = 1_500
const SUBAGENT_WAKE_MAX_RETRY_DELAY_MS = 5_000
const SUBAGENT_WAKE_MAX_ATTEMPTS = 40
/** 唤醒预算只覆盖运行时重建，真正的模型往返由运行自身控制。 */
const SUBAGENT_WAKE_RESUME_TIMEOUT_MS = 30_000


export function createDesktopSubagentWake(options: {
  readExternal?: Parameters<typeof flushBackgroundWaits>[4]
  db: SqlDataRuntime['db']
  databasePath: string
  ownerId: string
  signal: AbortSignal
  notify: (sessionId: number, runId: string) => void
  startBackgroundWake: (parent: RunIdentity, signal: AbortSignal) => Promise<boolean>
  activeRunDone: (sessionId: number) => Promise<void> | undefined
  resumeCheckpoint: (checkpoint: RunCheckpoint<CanonicalRunContext>, signal: AbortSignal) => Promise<boolean>
}) {
  const { db, databasePath, ownerId, signal, notify, activeRunDone, resumeCheckpoint, startBackgroundWake } = options
  const subagentWakes = new Map<string, Promise<void>>()
  let backgroundTimer: ReturnType<typeof setTimeout> | undefined
  let backgroundScan = Promise.resolve()
  let pendingScans = 0
  function scanBackgroundWaits() {
    if (signal.aborted) return backgroundScan
    pendingScans++
    backgroundScan = backgroundScan.catch(() => {}).then(async () => {
      if (signal.aborted) return
      clearTimeout(backgroundTimer)
      try {
        const secret = await loadSqliteAgentRunSecret(db, databasePath)
        const inbox = createAgentInbox(db, secret)
        const count = await flushBackgroundWaits(db, ownerId, Date.now(), inbox.enqueueBackgroundWait, options.readExternal)
        const pendingRuns = await readBackgroundWakeCandidates(db, ownerId, undefined, 'sqlite')
        for (const identity of pendingRuns) {
          if (signal.aborted) break
          await startBackgroundWake(identity, signal)
        }
        const deadline = await readNextBackgroundWaitDeadline(db, ownerId)
        if (!signal.aborted && (deadline !== null || count === 64 || pendingRuns.length > 0)) {
          backgroundTimer = setTimeout(() => { void scanBackgroundWaits() },
            count === 64 ? 0 : Math.min(pendingRuns.length ? 1000 : Infinity, deadline === null ? Infinity : Math.max(0, deadline - Date.now())))
          backgroundTimer.unref()
        }
      } catch {
        if (!signal.aborted) {
          backgroundTimer = setTimeout(() => { void scanBackgroundWaits() }, 1000)
          backgroundTimer.unref()
        }
      }
    }).finally(() => { pendingScans-- })
    return backgroundScan
  }
  const deadlineTimers = new Map<string, ReturnType<typeof setTimeout>>()
  signal.addEventListener('abort', () => {
    clearTimeout(backgroundTimer)
    for (const timer of deadlineTimers.values()) clearTimeout(timer)
    deadlineTimers.clear()
  }, { once: true })

  function scheduleSubagentDeadline(identity: RunIdentity, deadline: number) {
    if (signal.aborted) return
    const key = JSON.stringify([identity.sessionId, identity.runId])
    const previous = deadlineTimers.get(key)
    if (previous) clearTimeout(previous)
    const timer = setTimeout(() => {
      deadlineTimers.delete(key)
      scheduleSubagentWake(identity)
    }, Math.max(0, deadline - Date.now()))
    timer.unref()
    deadlineTimers.set(key, timer)
  }

  async function attemptSubagentWake(parent: RunIdentity): Promise<void> {
    const sessionId = Number(parent.sessionId)
    const active = activeRunDone(sessionId)
    if (active) {
      await Promise.allSettled([active])
      // 回报可能恰好落在最后一次收件箱读取与终态提交之间。
      if (!signal.aborted) await scanBackgroundWaits()
    }
    if (signal.aborted) return
    const { rows: [admission] } = await runParents.wakeAdmission(db, ownerId, parent, sessionId)
    if (!admission) return
    const recipient = { ...parent, runId: admission.run_id }
    const secret = await loadSqliteAgentRunSecret(db, databasePath)
    const store = createSqliteAgentRunStore<CanonicalRunContext>(db, secret, {
      async writeHistory() { throw new Error('只读子运行唤醒不接受历史写入') },
    })
    const checkpoint = await store.read(recipient)
    if (checkpoint?.status !== 'waiting') return
    const { rows: [control] } = await runParents.wakeControl(db, ownerId, parent, sessionId)
    if (control?.cancel_requested === 1) {
      // 用户已取消等待中的父运行：直接结算，不再续跑。
      if (await settleCancelledSqliteSubagentWait(db, databasePath, recipient)) {
        notify(sessionId, parent.runId)
        return
      }
      // 会话被用户的新一轮消息占用：退避重试，等会话收尾后再结算。
      throw new AgentRunError('conflict', '会话正在执行')
    }
    const ready = checkpoint.subagentWaitChildId
      ? (checkpoint.subagentWaitDeadline != null && checkpoint.subagentWaitDeadline <= Date.now())
        || !await store.isSubagentPending(recipient, checkpoint.subagentWaitChildId)
      : checkpoint.agentInboxWaiting && (checkpoint.phase === 'decision'
        ? !await store.hasPendingSubagents?.(recipient, checkpoint.backgroundSubagentIds)
        : Boolean((await store.readAgentInbox?.(recipient))?.length || (await store.readSubagentFinals?.(recipient))?.length))
    if (!ready) return
    await resumeCheckpoint(checkpoint, AbortSignal.any([signal, AbortSignal.timeout(SUBAGENT_WAKE_RESUME_TIMEOUT_MS)]))
  }

  function scheduleSubagentWake(parent: RunIdentity) {
    if (parent.ownerId !== ownerId || signal.aborted) return
    void scanBackgroundWaits()
    const key = parent.sessionId
    const previous = subagentWakes.get(key)
    const wake = Promise.resolve(previous).then(async () => {
      for (let attempt = 0; attempt < SUBAGENT_WAKE_MAX_ATTEMPTS; attempt++) {
        if (signal.aborted) return
        try {
          await attemptSubagentWake(parent)
          return
        }
        catch (error) {
          // 会话被用户的新一轮消息占用：退避后重试，等待中的父运行不能就此搁置。
          if (!(error instanceof AgentRunError) || error.code !== 'conflict') throw error
          const delay = Math.min(SUBAGENT_WAKE_RETRY_MS * (attempt + 1), SUBAGENT_WAKE_MAX_RETRY_DELAY_MS)
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, delay)
            signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
          })
        }
      }
      // 重试预算用尽：父运行保留等待状态，交由下一次交付唤醒或独占启动恢复兜底。
      notify(Number(parent.sessionId), parent.runId)
    }).catch(() => {
      // 已提交的等待和终态继续保留，供独占启动恢复。
      notify(Number(parent.sessionId), parent.runId)
    }).finally(() => {
      if (subagentWakes.get(key) === wake) subagentWakes.delete(key)
    })
    subagentWakes.set(key, wake)
  }

  return {
    scheduleSubagentWake, scheduleSubagentDeadline, scanBackgroundWaits,
    // 回执已提交但父运行仍在重建时，也不能置换宿主。
    hasPendingWake: () => pendingScans > 0 || subagentWakes.size > 0,
    async drain() { await Promise.allSettled([backgroundScan, ...subagentWakes.values()]) },
  }
}
