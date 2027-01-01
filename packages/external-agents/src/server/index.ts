import { asyncCard, asyncReply, readAsyncReply, readContinuation } from './drivers/codex/questions.js'
import { validateCardAnswer } from './drivers/questions.js'
import { classifyRunFailure, publicRunFailure, type RunFailure } from '@gugu/model-gateway/run-failure'
import { CreationDiagnostics, type CreationFailure } from './creation-diagnostics.js'
import type { QueuedSend } from './queue.js'
import { AcpProfiles } from './drivers/acp/profile.js'
import { isExternalRunActive, nativeDrivers, nativeProviders, supportsApprovalMode } from '../shared/ui.js'
import { Discovery } from './discovery/index.js'
import { DiscoveryCache } from './discovery/cache.js'
import { ConnectionManager, connectionStatus } from './connection-manager.js'
import { CodexHome, LoginRequired } from './codex-home.js'
import { SessionCache } from './session-cache.js'
import { IdleResources } from './idle-resources.js'
import { SESSION_IDLE_TTL_MS, SessionPool, type WarmSessionScope } from './session-pool.js'
import { agentMessagePolicy, formatAgentMessageText, unwrapDeliveredText } from '@gugu/model-gateway/projection'
import { SessionCatalog, validNativeId } from './catalog.js'
import { PartialSelection, resolveInitialNativeModel } from './drivers/models.js'
import { mergeTool, settleTool } from './drivers/tools.js'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { displayTurn, splitTurnContext, turnContextSuffix } from '../shared/turn-context.js'
import { type HistoryLocations, type HistoryEvent, displayContent, promptInput, withPaths, handoffDisplay, historyText, referenceLabel, waitNoticeDisplay } from './input.js'
import { driverHistoryNotice, driverHistoryQuestion } from './drivers/acp/providers.js'
import type { ApprovalMode, AgentContent, AgentMessage, AgentRunEvent, MediaContent } from '../shared/ir.js'
import type { ExternalSessionRef } from '../shared/contracts.js'
import type {
  Command,
  QueueChange,
  ExternalSessionDetail,
  ExternalMessage,
  MessageOrigin,
  NativeDriver,
  ExternalDeliveryState,
} from '../shared/ui.js'
import { Registry, waitBinding, deliveryFailure, blocked, draftSession, type Binding, type WorkspaceChange, type ExternalWait } from './store.js'
import { canResumeAcp, NativeDriverClient, fingerprint } from './drivers/native.js'
import { MissingHistory, Rejected, UnloadedThread, WriterBusy, str } from './rpc.js'
import { sameWorkspaceIdentity } from '../shared/workspace-identity.js'
export { Registry }
export { ExternalDirectory, type LocalTools } from './directory.js'
type Directory = { path: string; identity: string; name?: string }

const creationFailures = {
  client_unavailable: '未创建会话，无法连接或验证原生客户端',
  model_catalog_unavailable: '未创建会话，无法读取原生模型目录',
  model_selection_changed: '未创建会话，已确认的模型或推理档位已变化，请重新查询目录',
  workspace_unavailable: '未创建会话，工作区不可用或授权已变化',
  creation_failed: '未创建会话，无法保存本地会话',
}
export class PeerCreationNotStarted extends Error {
  readonly code: keyof typeof creationFailures
  constructor(code: keyof typeof creationFailures) {
    super(creationFailures[code])
    this.code = code
  }
}
export const expiredInteraction = '请求已过期或取消，未授权本次操作。'

// 对象标识只进本机会话回执，模型只接收用户选择的快照。
function outgoingTurn(raw: string, paths: Parameters<typeof withPaths>[1]) {
  const { text, items } = splitTurnContext(raw)
  const targets = items.map(item => Number.isSafeInteger(item.targetId) && Number(item.targetId) > 0 ? String(item.targetId) : '')
  const prompt = targets.some(Boolean) ? text + turnContextSuffix(items.map(({ targetId, ...item }) => item)) : raw
  const body = paths.length ? withPaths(prompt, paths) : prompt
  return { body, source: targets.some(Boolean) ? JSON.stringify({ digest: fingerprint(body), targets }) : undefined }
}

function shortTitle(text: string) {
  const line = text.trim().split(/[\r\n]/, 1)[0]!.replace(/\s+/g, ' ')
  const chars = Array.from(line)
  return chars.length > 32 ? chars.slice(0, 31).join('') + '…' : line
}

type Live = {
  answering?: Promise<void>
  lastChoice?: { group: string; requestId: string }
  persistentStartedAt?: number
  approval: ApprovalMode
  poolScope: WarmSessionScope
  initialRevision: number
  preferenceRevision: number
  syncTitle?: boolean
  firstTitle?: string
  workspace?: WorkspaceChange
  toolGate?: { scope: 'local' | 'owner'; requestId: string; settle: (allowed?: boolean) => void }
  warm?: boolean
  reused?: boolean
  client: NativeDriverClient
  delivery: string
  seq: number
  sent: boolean
  stop: boolean
}
const writerBusy = 'Codex 尚未释放会话写锁，暂时无法核对执行结果。'
const now = () => new Date().toISOString()
class EmptyWorkBuddyHistory extends Error {}
const missingWorkBuddyHistory = 'WorkBuddy 在当前工作区未返回已有会话的历史，请核对目录后重新加载。'
const ref = (b: Binding): ExternalSessionRef => ({
  runnerId: 'local',
  driverInstanceId: b.instance,
  nativeSessionId: b.native,
})
function driver(v: string): NativeDriver {
  const id = nativeDrivers.find(id => id === v)
  if (!id) throw new Error()
  return id
}
export class ExternalService {
  private readonly managers = new Map<NativeDriver, ConnectionManager>()
  private readonly discovery: Discovery
  private readonly pool: SessionPool
  private readonly codex?: CodexHome
  private starting = new Set<string>()

  private take(id: NativeDriver) {
    const snapshot = this.managers.get(id)?.snapshot
    if (!snapshot?.instance || !snapshot.status.version || snapshot.instance !== this.identities.get(id)) return
    const client = this.pool.take(id)
    if (client) this.clients.add(client)
    return client
  }
  private readonly approvals = new Map<string, { delivery: string; mode: ApprovalMode; stats: NativeDriverClient['permissions'] }>()

  permissionStats(b: Binding) {
    const entry = this.approvals.get(b.id)
    if (!entry || entry.delivery !== b.latest) return null
    return { delivery_id: entry.delivery, approval_mode: entry.mode, ...entry.stats.snapshot() }
  }

  runMode(b: Binding) {
    const live = this.active.get(b.id)
    return live && live.delivery === b.latest ? live.approval : null
  }

  private active = new Map<string, Live>()
  private pendingSends = 0

  hasActiveWork(): boolean {
    return this.pendingSends > 0 || this.active.size > 0 || this.starting.size > 0 ||
      this.draining.size > 0 || this.steering.size > 0
  }
  private clients = new Set<NativeDriverClient>()
  private historyLocations: HistoryLocations = new WeakMap()
  private pressure = 0
  private readonly uses = new Map<string, number>()
  private readonly cache = new SessionCache(key =>
    this.uses.has(key) || this.active.has(key) || this.starting.has(key) || this.restoring.has(key) ||
    this.configuring.has(key) || this.deleting.has(key) || this.draining.has(key) || this.steering.has(key))

  private parkDetail(key: string) {
    if (!this.closed) this.cache.park(key, this.pressure >= 2)
  }

  private readonly idleManagers = new IdleResources<NativeDriver, NativeDriver>(nativeDrivers.length, SESSION_IDLE_TTL_MS, id => {
    const manager = this.managers.get(id)
    if (!manager || this.closed || this.uses.has(id)) return
    // 正常内存压力下保留轻量管理连接，避免 Codex 等驱动切换时反复冷启动；仅压力升高或退出时回收。
    if (this.pressure < 2 || manager.busy || manager.usageState?.refreshing || this.changing.has(id) ||
        [...this.active.keys()].some(key => this.cache.get(key)?.driverId === id)) {
      this.idleManagers.park(id, id)
      return
    }
    this.managers.delete(id)
    manager.close()
    this.changed('idle:' + id, randomUUID(), 1, this.store.generation)
  })

  setMemoryPressure(level: number) {
    this.pressure = level
    this.pool.setPressure(level)
    if (level >= 2) {
      this.cache.trim()
      this.idleManagers.clear()
    }
  }
  private identities = new Map<string, string>()
  private closed = false
  private deleting = new Set<string>()
  private configuring = new Set<string>()
  private restoring = new Map<string, Promise<void>>()
  constructor(
    private store: Registry,
    private directory: (id: string) => Promise<Directory>,
    private changed: (id: string, delivery: string, seq: number, generation: string) => void,
    private resolveDrop?: (id: string) => Promise<{ path: string; type?: string } | null>,
    private validateHost?: () => void,
    private reportProbeFailure?: (failure: import('../shared/ui.js').ExternalProbeFailure) => void,
    private resolveHistoryFile?: (path: string) => Promise<{ id: string; kind: string } | null>,
    private calendar?: () => Promise<(HistoryEvent & { id: number })[]>,
    private reportCreationFailure?: (failure: CreationFailure) => void,
  ) {
    const cache = new DiscoveryCache(store.clientRoot('discovery'),
      (id, instance) => store.hasInstance(id, instance))
    this.discovery = new Discovery(cache, new AcpProfiles(store.clientRoot('acp'), store))
    const root = store.clientRoot('codex')
    if (root) this.codex = new CodexHome(root, () => store.list(), cache)
    this.pool = new SessionPool(this.codex, this.discovery)
  }
  onWaitChange?: (session: number) => void
  accessFor?: (id: string) => import('./mcp.js').McpAccess | undefined
  private changing = new Set<NativeDriver>()
  private enabled(id: NativeDriver) {
    return !this.changing.has(id) && this.discovery.cache.read(id).enabled !== false
  }
  private visible(b: Binding) {
    const prefs = this.discovery.cache.read(b.driver)
    const current = this.identities.get(b.driver) ?? prefs.instance
    return this.enabled(b.driver) && !prefs.signedOut &&
      (!current || current === b.instance) && this.catalog.visible(b)
  }
  private notifySettings(id: NativeDriver) {
    this.changed('connection:' + id, randomUUID(), 1, this.store.generation)
    this.changed('bindings', randomUUID(), 1, this.store.generation)
  }
  private async configure(c: Extract<Command, { action: 'configure' | 'signOut' }>, validate?: () => void) {
    const id = driver(c.driverId)
    validate?.()
    if (this.changing.has(id)) throw new Error()
    if (c.action === 'configure') {
      if (typeof c.enabled !== 'boolean') throw new Error()
      if (c.option === 'showUsage') {
        this.discovery.cache.save(id, { showUsage: c.enabled })
        this.changed('connection:' + id, randomUUID(), 1, this.store.generation)
        return
      }
      if (c.option !== 'enabled') throw new Error()
      if (c.enabled) {
        this.discovery.cache.save(id, { enabled: true })
        this.notifySettings(id)
        return
      }
    }
    const manager = this.managers.get(id)
    if (c.confirmed !== true || manager?.busy || [...this.clients].some(client => client.driver === id) ||
        this.store.list().some(b => b.driver === id && (this.active.has(b.id) || this.restoring.has(b.id) ||
          this.deleting.has(b.id) || this.configuring.has(b.id)))) throw new Error()
    this.changing.add(id)
    try {
      if (c.action === 'signOut') {
        const snapshot = manager?.snapshot
        if (id !== 'antigravity' || !snapshot?.client || !snapshot.instance) throw new Error()
        await snapshot.client.signOut(snapshot.instance)
        if (this.closed) throw new Error()
        this.discovery.cache.save(id, { signedOut: true, lastApproval: undefined })
      } else this.discovery.cache.save(id, { enabled: false, lastApproval: undefined })
      this.pool.discard(id)
      manager?.close()
      this.managers.delete(id)
      this.identities.delete(id)
      this.invalidateAccount(id)
      this.store.resetApprovals(id)
      this.store.setMcp(id, false)
    } finally {
      this.changing.delete(id)
      if (!this.closed) this.notifySettings(id)
    }
  }
  private client(id: NativeDriver, mode?: ApprovalMode, session?: string) {
    if (this.closed || !this.enabled(id)) throw new Error()
    const client = new NativeDriverClient(driver(id), mode, session ? this.accessFor?.(session) : undefined, this.codex, this.discovery)
    this.clients.add(client)
    return client
  }
  private release(client: NativeDriverClient) {
    this.clients.delete(client)
    client.close()
  }
  close() {
    this.closed = true
    for (const manager of this.managers.values()) manager.close()
    this.managers.clear()
    this.pool.close()
    this.codex?.close()
    for (const client of this.clients) client.close()
    for (const live of this.active.values()) live.toolGate?.settle()
    this.active.clear()
    this.approvals.clear()
    this.clients.clear()
    this.checked.clear()
    this.cache.clear()
    this.idleManagers.clear()
    this.store.close()
  }
  private readonly catalog = new SessionCatalog()
  visibleBindings() {
    return this.store.list().filter(b => this.visible(b))
  }
  private syncCatalog(id: NativeDriver, force = false, validate?: () => void) {
    // DSH 列表会省略活跃会话，无法根据缺席清理绑定。
    if (!this.enabled(id) || !nativeProviders[id].syncCatalog) return Promise.resolve()
    return this.catalog.sync(id, force, async () => {
      const snapshot = this.store.list().filter(b => b.driver === id && validNativeId(b.native))
      if (!snapshot.length) return
      const { client, instance } = await this.manager(id).get()
      if (!client || !instance) throw new Error()
      const bindings = snapshot.filter(b => b.instance === instance)
      if (!bindings.length || this.closed) return
      const states = await client.catalog(new Set(bindings.map(b => b.native)))
      const eligible = (b: Binding) => {
        if (this.closed || this.active.has(b.id) || this.configuring.has(b.id) ||
            this.deleting.has(b.id) || !this.store.has(b.id)) return false
        const current = this.store.get(b.id)
        return current.driver === id && current.instance === instance && current.native === b.native &&
          current.number === b.number && current.identity === b.identity &&
          current.revision === b.revision && current.latest === b.latest &&
          current.intent === b.intent && current.state === b.state &&
          (!blocked(current.state) || current.state === 'unknown')
      }
      for (const b of bindings) {
        if (!eligible(b)) continue
        if (!states.has(b.native)) {
          // 管理连接只能读。需要恢复线程时借用独立进程，完成后立即释放写锁。
          const presence = await client.inspectSession(ref(b), async () => {
            const inspector = this.client(id)
            try {
              if ((await inspector.probe()).instance !== instance || !eligible(b)) return 'unknown'
              return await inspector.inspectSession(ref(b))
            } finally {
              this.release(inspector)
            }
          }).catch(() => 'unknown' as const)
          // 精确读取能确认存在，但无法区分归档。仅正常列表命中时解除隐藏。
          if (presence !== 'exists') states.set(b.native, presence)
        }
      }
      // 同时打开列表首项时，等待原生历史恢复完成，再复核是否仍是同一次绑定。
      await Promise.all(bindings.map(b => this.restoring.get(b.id)))
      if (this.closed) return
      await client.verify(instance)
      validate?.()
      for (const b of bindings) {
        const presence = states.get(b.native)
        if (!presence || presence === 'unknown' || !eligible(b) || this.restoring.has(b.id)) continue
        if (presence === 'missing') {
          this.removeBinding(b, true)
        } else {
          if (!this.catalog.setArchived(b.id, presence === 'archived')) continue
          this.cache.delete(b.id)
        }
        this.changed(b.id, 'catalog', 1, this.store.generation)
      }
    })
  }
  private removeBinding(b: Binding, missing: boolean) {
    this.pool.discardSession(b.id)
    this.store.removeDeletedSession(b.id, missing)
    this.catalog.setArchived(b.id, false)
    this.approvals.delete(b.id)
    this.checked.delete(b.id)
    this.cache.delete(b.id)
  }
  installations(value: string) {
    return this.discovery.installations(driver(value))
  }

  // 手动路径来自宿主选择器，自动候选在共享定位服务中重新校验。
  async selectInstallation(value: string, path: string, validate: () => void, detected = false) {
    const id = driver(value)
    const check = () => {
      validate()
      if (this.closed || !this.enabled(id) || [...this.clients].some(client => client.driver === id)) throw new Error()
    }
    check()
    if (detected) await this.discovery.selectDetected(id, path, check)
    else await this.discovery.select(id, path, check)
    this.pool.discard(id)
    this.managers.get(id)?.close()
    this.managers.delete(id)
    this.identities.delete(id)
  }

  // 主窗口就绪后仅预热轻量管理连接（不预热执行进程），避免首次切入外部 Agent 时冷启动卡顿。
  async preconnect() {
    if (this.closed) return
    await Promise.all(nativeDrivers.map(async id => {
      if (!this.enabled(id)) return
      const manager = this.manager(id)
      const snapshot = await manager.get()
      if (!this.closed && manager.snapshot === snapshot) manager.usage()
    }))
  }

  sweepIdleProcesses() {
    this.pool.sweep()
    this.idleManagers.sweep()
    this.cache.sweep()
  }

  resetApprovals() {
    for (const id of nativeDrivers) if (this.discovery.cache.read(id).lastApproval)
      this.discovery.cache.save(id, { lastApproval: undefined })
    this.store.resetApprovals()
  }
  private manager(id: NativeDriver) {
    if (!this.enabled(id)) throw new Error()
    let manager = this.managers.get(id)
    if (manager) return manager
    manager = new ConnectionManager(id, ({ status, instance }, notify) => {
      if (this.closed) return
      this.pool.discard(id)
      if (instance && status.version) {
        const previous = this.discovery.cache.read(id)
        if (previous.instance !== instance || previous.signedOut) {
          if (previous.instance && previous.instance !== instance) this.store.setMcp(id, false)
          this.discovery.cache.save(id, { instance, signedOut: false, lastApproval: undefined })
          if (previous.instance || previous.signedOut || this.store.list().some(b => b.driver === id && b.instance !== instance))
            this.changed('bindings', randomUUID(), 1, this.store.generation)
        }
        this.store.resetApprovals(id, instance)
        this.identities.set(id, instance)
        this.invalidateAccount(id)
      } else if (status.state !== 'error') {
        if (status.state === 'needs_login' || status.state === 'installed') this.store.resetApprovals(id)
        this.identities.delete(id)
        this.invalidateAccount(id)
      }
      if (notify) this.changed('connection:' + id, 'connection', 1, this.store.generation)
    }, this.codex, this.discovery, () => {
      if (!this.closed) this.changed('usage:' + id, randomUUID(), 1, this.store.generation)
    }, () => {
      // 暂停旧身份和预热连接，等重新探测完成后再决定是否清理会话。
      this.identities.delete(id)
      this.pool.discard(id)
    }, this.reportProbeFailure)
    this.managers.set(id, manager)
    if (!this.uses.has(id)) this.idleManagers.park(id, id)
    return manager
  }
  private invalidateAccount(id: NativeDriver) {
    for (const [key, detail] of this.cache) {
      if (detail.driverId === id && this.store.get(key).instance !== this.identities.get(id)) {
        const live = this.active.get(key)
        if (live) {
          this.commit(this.store.get(key), live, 'unknown')
          this.active.delete(key)
          live.client.close()
        }
        this.cache.delete(key)
        this.approvals.delete(key)
      }
    }
  }
  connected(b: Binding) {
    return !this.closed && this.enabled(b.driver) && this.identities.get(b.driver) === b.instance
  }
  async acceptsImages(b: Binding) {
    const detail = await this.read(b)
    return !!detail.models?.find(model => model.id === detail.selectedModelId)?.image
  }
  async root(b: Binding) {
    const dir = await this.directory(b.directory)
    if (this.closed || dir.path !== b.workspace || !sameWorkspaceIdentity(b.identity, dir.identity)) throw new Error()
    return dir.path
  }
  // 仅读取当前投递的缓存卡片，禁止触发原生历史加载或返回标题、参数、输出。
  activity(b: Binding) {
    return projectToolActivity(this.cache.get(b.id)?.messages, b.latest)
  }
  waitingForInput(b: Binding) {
    return !!this.waitingQuestion(b)
  }
  waitingQuestion(b: Binding) {
    const card = this.cache.get(b.id)?.pendingInteraction
    return b.state === 'waiting' && card?.kind === 'question' && !card.expired &&
      card.deliveryId === b.latest && !!b.latest && this.store.pendingRequest(b.latest,card.requestId) ? card : undefined
  }
  // 异步提问不是阻塞中的 RPC。只在对外展示时投影，不改变运行状态或占用同步请求槽。
  private asyncPending(b: Binding) {
    if (b.driver !== 'codex' || (blocked(b.state) && !(b.state === 'running' && b.run &&
        this.active.get(b.id)?.delivery === b.latest))) return
    const detail = this.cache.get(b.id)
    if (detail?.pendingInteraction || detail?.lastError) return
    if (!blocked(b.state)) {
      const restored = this.store.questions.pending(b.id, waitBinding(b))
      if (restored && !this.store.receipt(b.id, restored.requestId)) return restored
    }
    for (const msg of detail?.messages ?? []) {
      if (!msg.asyncQuestion) continue
      const card = asyncCard(b.id, b.latest ?? '', msg.createdAt, msg.asyncQuestion)
      if (!this.store.receipt(b.id, card.requestId)) return card
    }
  }
  private view(b: Binding, summaryOnly = false): ExternalSessionDetail {
    const cached = this.cache.get(b.id)
    const preview = this.cache.preview(b.id)
    const persistentStartedAt = summaryOnly ? undefined : this.active.get(b.id)?.persistentStartedAt
    return {
      id: b.id,
      title: b.title,
      ...(!summaryOnly && this.store.pending(b.id)),
      persistentRun: persistentStartedAt !== undefined, persistentStartedAt,
      steerDelivery: !summaryOnly && b.driver === 'codex' && b.state === 'running' && b.run &&
        this.active.get(b.id)?.delivery === b.latest ? b.latest ?? undefined : undefined,
      titleSync: cached?.titleSync ?? preview?.titleSync,
      draftSession: draftSession(b),
      ...(b.latest ? { deliveryId: b.latest } : {}),
      ...(b.state === 'waiting' && cached?.pendingInteraction && cached.pendingInteraction.deliveryId === b.latest
        ? { interactionId: cached.pendingInteraction.requestId } : {}),
      sessionNumber: b.number + 2147483647,
      driverId: b.driver,
      workspace: b.workspace,
      directoryId: b.directory,
      approval: b.approval,
      effort: b.effort ?? (nativeProviders[b.driver].effort === 'config' ? cached?.effort ?? preview?.effort : undefined),
      revision: b.revision,
      updatedAt: b.updated,
      state: b.state,
      messageCount: cached?.messages.length ?? preview?.messageCount ?? 0,
      hasPendingInteraction: b.state === 'waiting' || (summaryOnly && !!this.asyncPending(b)),
      lastPreview: cached ? (cached.messages.at(-1)?.notice?.text ?? cached.messages.at(-1)?.text ?? '').slice(0, 80) : preview?.lastPreview ?? '',
      selectedModelId: b.model ?? cached?.selectedModelId ?? preview?.selectedModelId,
      commands: summaryOnly ? undefined : cached?.commands,
      models: summaryOnly ? undefined : cached?.models,
      messages: cached?.messages ?? [],
      pendingInteraction: cached?.pendingInteraction ?? null,
      lastError: b.intent ? '模型修改结果待核对' : cached?.lastError,
      ...(!summaryOnly && b.state === 'failed' && { runFailure: deliveryFailure(b.failure_code) }),
    }
  }
  async applyPreference(
    b: Binding,
    request: string,
    model: string,
    effort: string | undefined,
    result: Record<string, unknown>,
    valid: () => void,
  ) {
    if (
      this.deleting.has(b.id) ||
      this.configuring.has(b.id) ||
      this.active.has(b.id) ||
      this.restoring.has(b.id)
    )
      throw new Error()
    const receipt = { request, revision: b.revision, value: JSON.stringify(result) }
    // 与桌面选择器一致。DSH 的 ACP 目录随当前账号变化，另开连接恢复可能丢失原账号选项。
    // 保存已确认的完整 ID，下一轮由实际发送连接选择并校验，失败时禁止使用默认账号代发。
    if (draftSession(b) || b.driver === 'codex' || b.driver === 'dsh' || !result.changed) {
      valid()
      this.store.selectModel(b.id, model, effort, receipt)
      const detail = this.cache.get(b.id)
      if (detail && b.driver === 'dsh') detail.effort = effort
      this.changed(b.id, request, 1, this.store.generation)
      return result
    }
    this.configuring.add(b.id)
    const client = this.client(b.driver)
    let attempted = false
    try {
      const path = await this.root(b)
      if ((await client.probe(false, path)).instance !== b.instance) throw new Error()
      await client.resume(ref(b), path)
      if (!client.models.options.some((o) => o.id === model)) throw new Error()
      valid()
      this.store.beginConfig(b, request)
      attempted = true
      await client.selectModel(model)
      valid()
      const verified = { ...result, status: 'verified' }
      this.store.selectModel(b.id, model, effort, { ...receipt, value: JSON.stringify(verified) })
      return verified
    } catch (error) {
      if (error instanceof PartialSelection && attempted && !this.closed) {
        const partial = {
          ...result,
          status: 'partial',
          current: { model_id: error.actual },
          error: '档位未生效，请核对当前模型',
        }
        this.store.selectModel(b.id, error.actual, undefined, { ...receipt, value: JSON.stringify(partial) })
        return partial
      }
      return attempted
        ? { status: 'unknown', error: '未能核对原生模型，请先核对会话' }
        : { error: '无法验证目标会话或模型' }
    } finally {
      this.configuring.delete(b.id)
      this.release(client)
      if (!this.closed) this.changed(b.id, request, 1, this.store.generation)
    }
  }
  private historyMessages(b: Binding, items: readonly AgentMessage[]) {
    // 原生历史只有 user 角色。仅凭当前账号、目标会话的投递凭证恢复来源，旧版 UUID 不猜测归属。
    const targets = new Map<string, string[]>()
    const origins = new Map<string, MessageOrigin>()
    const continuations = new Set<string>()
    const wakes = new Set<string>()
    for (const { source } of this.store.deliverySources(b.id)) {
      if (typeof source !== 'string' || !source.startsWith('{')) continue
      const record = JSON.parse(source)
      if (record.continuation === true) continuations.add(record.digest)
      if (record.origin) origins.set(record.digest, record.origin)
      if (record.background_wait && typeof record.digest === 'string') wakes.add(record.digest)
      if (Array.isArray(record.targets)) {
        const prior = targets.get(record.digest)
        // 两个不同对象可能有完全相同的正文和标题，冲突时不猜测。
        targets.set(record.digest, prior && JSON.stringify(prior) !== JSON.stringify(record.targets) ? [] : record.targets)
      }
    }
    const timingByDigest = new Map<string, Array<{ startedAt: string | null; completedAt: string | null }>>()
    for (const row of this.store.deliveryTimings(b.id)) {
      let key = row.digest
      if (row.source && row.source.startsWith('{')) {
        try {
          const parsed = JSON.parse(row.source)
          if (typeof parsed.digest === 'string') key = parsed.digest
        } catch { /* ignore malformed source metadata */ }
      }
      const list = timingByDigest.get(key)
      const entry = { startedAt: row.startedAt, completedAt: row.completedAt }
      if (list) list.push(entry)
      else timingByDigest.set(key, [entry])
    }
    let activeTiming: { startedAt: string | null; completedAt: string | null } | undefined
    const pending = new Map<string, NonNullable<ExternalMessage['asyncQuestion']>>()
    return items.map<ExternalMessage>((m) => {
      if (m.role === 'context_compacted') {
        return {
          id: m.id,
          role: 'context_compacted' as const,
          text: '',
          createdAt: m.createdAt ?? '',
        }
      }
      const { text, ...attachments } = displayContent(m.content)
      const digest = m.role === 'user' ? fingerprint(text) : ''
      if (m.role === 'user') {
        activeTiming = timingByDigest.get(digest)?.shift()
      }
      const handoffFrom = m.role === 'user' ? origins.get(digest) : undefined
      if (handoffFrom) origins.delete(digest)
      const wake = m.role === 'user' ? wakes.delete(digest) : false
      const wakePrefix = agentMessagePolicy + '\n[agent_wait_result]\n'
      const fallbackTime = m.role === 'user' ? activeTiming?.startedAt : activeTiming?.completedAt
      const rawUser = wake && text.startsWith(wakePrefix) ? text.slice(wakePrefix.length) : text
      const notice = wake ? waitNoticeDisplay(rawUser)
        : handoffFrom ? undefined
        : m.role === 'user' ? driverHistoryNotice(b.driver, text) : undefined
      if (m.asyncQuestion) pending.set(m.asyncQuestion.itemId, m.asyncQuestion)
      const reply = m.role === 'user' && !handoffFrom && !wake
        ? continuations.delete(digest) ? readContinuation(text) : pending.size ? readAsyncReply(text, pending) : undefined
        : undefined
      const questionRecord = m.questionRecord ?? reply ?? (m.role === 'user' && !handoffFrom && !wake
        ? driverHistoryQuestion(b.driver, text) : undefined)
      const display = handoffFrom ? handoffDisplay(unwrapDeliveredText(text), this.historyLocations, targets.get(digest))
        : m.role === 'user' ? historyText(rawUser, this.historyLocations, targets.get(digest)) : { text }
      return {
        id: m.id,
        ...attachments,
        handoffFrom,
        role: m.role === 'user' ? 'user' : 'assistant',
        createdAt: m.createdAt || fallbackTime || '',
        tools: m.tools?.map((t) => settleTool(t)),
        ...display,
        ...(notice ? { notice } : {}),
        ...(m.asyncQuestion && { asyncQuestion: m.asyncQuestion }),
        ...(reply && { text: reply.items.map(i => i.answer).join('\n') }),
        ...(questionRecord ? { questionRecord } : {}),
      }
    }).filter(m => !m.asyncQuestion || pending.has(m.asyncQuestion.itemId))
  }
  private checkHistory(b: Binding, items: readonly AgentMessage[]) {
    if (b.driver === 'workbuddy' && !items.length && this.store.hasCompletedDelivery(b.id))
      throw new EmptyWorkBuddyHistory()
  }
  private async restore(b: Binding, check: boolean) {
    const reconcile = check && b.driver === 'codex' && b.state === 'unknown' ? b.run : null
    const shared = b.driver === 'codex' && !reconcile
    let dedicated: NativeDriverClient | undefined
    let canWarmWorkspace = false
    try {
      const path = await this.root(b)
      if (this.closed) return
      const manager = shared ? this.manager(b.driver) : this.managers.get(b.driver)
      const warm = !shared && manager?.snapshot?.instance === b.instance && this.connected(b)
        ? await this.pool.takeForHistory(b) : undefined
      let client: NativeDriverClient
      if (shared && manager) {
        const snapshot = await manager.get()
        if (!snapshot.client || snapshot.instance !== b.instance || this.closed) throw new Error()
        client = snapshot.client
      } else if (warm) {
        dedicated = warm
        this.clients.add(warm)
        client = warm
        if (!this.connected(b) || manager?.snapshot?.instance !== b.instance) throw new Error()
        await client.verify(b.instance)
        await this.root(b)
        if (!this.connected(b) || !client.usable || manager?.snapshot?.client === undefined) throw new Error()
      } else {
        dedicated = this.client(b.driver)
        client = dedicated
        const info = await client.probe(false, path)
        if (manager?.snapshot?.instance && manager.snapshot.instance !== info.instance) {
          void manager.get(true).catch(() => {})
          throw new Error()
        }
        if (!manager) this.store.resetApprovals(b.driver, info.instance)
        // 首次探测可能刚完成旧会话迁移。只接纳同一条绑定的实例变更。
        if (info.instance !== b.instance) {
          const current = this.store.get(b.id)
          if (current.instance !== info.instance || current.driver !== b.driver || current.native !== b.native ||
            current.identity !== b.identity || current.revision !== b.revision || current.latest !== b.latest) throw new Error()
          b = current
        }
        if (!manager) this.identities.set(b.driver, info.instance)
      }
      if (draftSession(b)) {
        const models = await this.draftModels(client)
        if (!this.closed && draftSession(this.store.get(b.id))) this.cache.set(b.id, { ...this.view(b), models })
        return
      }
      let resumed = false
      if (reconcile) {
        const run = reconcile
        const state = await client.reconcile(ref(b), run).catch(async error => {
          if (!(error instanceof UnloadedThread) || this.closed) throw error
          // 未加载不等于已删除。恢复同一线程后只重查原轮次，不重发消息。
          await client.resume(ref(b), path)
          resumed = true
          return client.reconcile(ref(b), run)
        })
        if (this.closed) return
        this.store.resolve(b, state)
      }
      // 浏览和刷新 Codex 历史只读，不为探测可写性加载线程。
      const readOnly = b.driver === 'codex' && !resumed
      const history = readOnly ? await client.readCodexHistory(ref(b), path)
        : { ...await (resumed ? client.readMessages(ref(b)) : client.restoreHistory(ref(b), path)), models: client.models }
      if (shared && (manager?.snapshot?.client !== client || !client.usable)) throw new Error()
      if (this.closed) return
      if (this.managers.get(b.driver)?.snapshot?.instance && !this.connected(b)) throw new Error()
      if (!readOnly && check && b.intent && client.models.selected && !this.configuring.has(b.id)) {
        const value = { status: 'reconciled', current: { model_id: client.models.current } }
        this.store.selectModel(b.id, client.models.current, client.models.effort, {
          request: b.intent,
          value: JSON.stringify(value),
          revision: this.store.get(b.id).revision,
        })
      }
      let current = this.store.get(b.id)
      if (current.latest !== b.latest || this.active.has(b.id)) return
      this.checkHistory(current, history.items)
      if (current.state === 'unknown' && !current.intent && current.latest) {
        const restarted = !!current.deliveryGeneration && current.deliveryGeneration !== this.store.generation
        // 旧版本附件投递和启动中断可能没有进程回执，仅在跨宿主重启后恢复。
        const resumable = current.driver === 'codex'
          ? restarted && 'idle' in history && history.idle
          : current.run?.startsWith('acp:')
            ? canResumeAcp(current.run, current.native, history.items, restarted)
            : restarted
        if (resumable) {
          this.store.recover(current.id, current.latest)
          current = this.store.get(b.id)
        }
      }
      this.cache.setReplayable(b.id, client.readHistory)
      const messages = !client.readHistory
        ? this.cache.get(b.id)?.messages ?? [] : this.historyMessages(b, history.items)
      this.cache.set(b.id, {
        ...this.view(current),
        messages,
        effort: current.effort ?? (!current.model || current.model === history.models.current ? history.models.effort : undefined),
        commands: client.availableCommands ?? this.cache.get(b.id)?.commands,
        models: history.models.options,
        selectedModelId: current.model ?? history.models.current,
        lastError: undefined,
      })
      canWarmWorkspace = !warm
    } catch (error) {
      if (!this.closed && error instanceof MissingHistory && validNativeId(b.native))
        void this.syncCatalog(b.driver, true).catch(() => {})
      if (!this.closed && !this.active.has(b.id))
        this.cache.set(b.id, {
          ...this.view(b),
          lastError: error instanceof EmptyWorkBuddyHistory ? missingWorkBuddyHistory :
            error instanceof WriterBusy ? writerBusy :
            error instanceof MissingHistory
              ? nativeProviders[b.driver].name + ' 未找到原生会话。咕咕会在核实后自动清理记录。'
              : b.driver === 'antigravity' && !(error instanceof LoginRequired)
                ? 'Antigravity 暂未能读取原会话。连接恢复后会重新加载，也可以手动刷新。'
                : '原生历史暂不可用，请检查登录账号和工作区后刷新。',
        })
    } finally {
      if (dedicated) this.release(dedicated)
      // 读取完成后再补位，避免后台启动与前台的历史插件争用资源。
      const snapshot = this.managers.get(b.driver)?.snapshot
      if (dedicated && canWarmWorkspace && this.connected(b) && snapshot?.instance === b.instance && snapshot.status.version)
        this.pool.warmAfterHistory(b, snapshot.status.version)
    }
  }
  private readonly checked = new Map<string, { delivery: string | null; at: number }>()
  private async read(b: Binding, check = false) {
    if (this.deleting.has(b.id) || !this.catalog.visible(b)) throw new Error()
    if (this.configuring.has(b.id)) return this.view(b)
    const previous = this.checked.get(b.id)
    const pending = b.state === 'unknown' || (!!b.intent && !this.configuring.has(b.id))
    const key = b.intent ?? b.latest
    if (pending && !this.active.has(b.id) && (!previous || previous.delivery !== key || Date.now() - previous.at > 10000))
      check = true
    // 失败的恢复结果可用于展示，但不能阻止用户再次读取。保留已有会话的运行错误和消息。
    const cached = this.cache.get(b.id)
    if (
      !this.active.has(b.id) &&
      (check || !cached || cached.lastError === missingWorkBuddyHistory || (cached.lastError && !cached.models && !cached.messages.length))
    ) {
      let task = this.restoring.get(b.id)
      if (!task) {
        if (pending) this.checked.set(b.id, { delivery: key, at: Date.now() })
        task = this.restore(b, check).finally(() => this.restoring.delete(b.id))
        this.restoring.set(b.id, task)
      }
      await task
    }
    return this.view(this.store.get(b.id))
  }
  async workspaceName(b: Binding) {
    if (b.directory === 'personal') return '个人文件'
    const current = await this.directory(b.directory)
    if (!sameWorkspaceIdentity(b.identity, current.identity) || current.path !== b.workspace) throw new Error('工作区已变化')
    return current.name
  }
  async requestWorkspace(b: Binding, directory: string, self: boolean, request: string,
    valid: () => void, confirm: (message: string, identity: string) => Promise<boolean>) {
    const live = this.active.get(b.id)
    const previousName = await this.workspaceName(b)
    valid()
    const result = { session_id: b.number + 2147483647, platform: b.driver,
      previous: { workspace_id: b.directory, workspace_name: previousName },
      current: { workspace_id: directory, workspace_name: previousName },
      changed: b.directory !== directory, effective_from: 'next_run', active_run_affected: false }
    if (live?.workspace?.receipt?.request === request) return { ...result, replayed: true }
    if (live?.workspace) return { error: '本轮已安排工作区切换，请等待任务结束' }
    if (!result.changed) return result
    if (!draftSession(b) && !nativeProviders[b.driver].switchWorkspace)
      return { error: '目标会话只能在原工作区继续。如需更换工作区，请新建会话。' }
    if (self ? !live || !live.sent || live.stop || live.delivery !== b.latest || b.state !== 'running'
      : blocked(b.state) || live) return { error: '目标会话忙碌' }
    const target = await this.directory(directory)
    result.current.workspace_name = directory === 'personal' ? '个人文件' : target.name
    valid()
    if (!await confirm(`${b.driver} #${result.session_id}「${b.title}」切换工作区
${b.workspace} → ${target.path}
下轮生效，恢复请求确认。`, target.identity))
      return { error: '需要用户确认' }
    const verified = await this.directory(directory)
    valid()
    const current = this.store.get(b.id)
    if (!this.connected(b) || current.latest !== b.latest || current.revision !== b.revision ||
        current.title !== b.title || target.identity !== verified.identity || target.path !== verified.path)
      return { error: '会话或目录已变化，请重新确认' }
    const change = { before: b, directory, target, receipt: { request, value: JSON.stringify(result) } }
    if (live) {
      // 本轮原生连接仍占用写锁。终态事务只更改下轮绑定，不重载运行中的原生会话。
      if (this.active.get(b.id) !== live || live.stop || live.workspace || current.state !== 'running')
        return { error: '当前任务已变化' }
      live.workspace = change
    } else {
      await this.switchWorkspace({ action: 'workspace', id: b.id, workspace: directory, revision: b.revision }, valid, change)
    }
    return result
  }
  private async switchWorkspace(c: Extract<Command, { action: 'workspace' }>, validate?: () => void, change?: WorkspaceChange) {
    const b = this.store.get(c.id)
    if (this.deleting.has(b.id) || !str(c.workspace).trim() || b.revision !== c.revision || blocked(b.state) || b.intent ||
        this.active.has(b.id) || this.configuring.has(b.id) || this.restoring.has(b.id) ||
        !this.connected(b)) throw new Error()
    if (b.directory === c.workspace) return this.view(b)
    if (!draftSession(b) && !nativeProviders[b.driver].switchWorkspace) throw new Error()
    this.pool.discardSession(b.id)

    // 用独立的请求确认连接恢复同一原生会话，不发送消息，也不沿用旧目录的批准。
    const client = this.client(b.driver)
    this.configuring.add(b.id)
    try {
      const target = change?.target ?? await this.directory(c.workspace)
      if (draftSession(b)) {
        validate?.()
        if (!this.connected(b) || this.closed) throw new Error()
        const current = this.store.switchWorkspace(change ?? { before: b, directory: c.workspace, target })
        this.changed(b.id, 'workspace', current.revision, this.store.generation)
        return this.view(current)
      }
      if ((await client.probe(false, target.path)).instance !== b.instance) throw new Error()
      validate?.()
      if (!this.connected(b)) throw new Error()
      await client.resume(ref(b), target.path)
      const history = await client.readMessages(ref(b))
      this.checkHistory(b, history.items)
      await client.verify(b.instance)
      const verified = await this.directory(c.workspace)
      validate?.()
      if (!this.connected(b) || target.path !== verified.path || target.identity !== verified.identity)
        throw new Error()
      const cached = this.cache.get(b.id)
      const messages = cached?.messages.length ? cached.messages : this.historyMessages(b, history.items)
      const current = this.store.switchWorkspace(change ?? { before: b, directory: c.workspace, target })
      const detail: ExternalSessionDetail = {
        ...this.view(current),
        messages,
        messageCount: messages.length,
        approval: 'confirm',
        models: client.models.options,
        selectedModelId: current.model ?? cached?.selectedModelId ?? client.models.current,
        lastError: undefined,
      }
      this.cache.set(b.id, detail)
      this.changed(b.id, 'workspace', current.revision, this.store.generation)
      return detail
    } finally {
      this.configuring.delete(b.id)
      this.release(client)
    }
  }
  // WorkBuddy 的 --help 只列静态 ID。预览、提交和草稿恢复优先使用同一账号的原生会话目录。
  private sessionModels(id: NativeDriver) {
    if (id === 'codex' || id === 'dsh') return
    for (const b of this.visibleBindings()) {
      if (b.driver !== id || !this.connected(b) || draftSession(b)) continue
      const detail = this.cache.get(b.id)
      if (detail?.models?.length && !detail.draftSession && !detail.lastError) return detail.models
    }
  }
  private async draftModels(client: NativeDriverClient) {
    const choices = (client.driver === 'workbuddy' ? this.sessionModels(client.driver) : undefined)
      ?? await client.listModels()
    return choices.map(choice => ({ ...choice, image: client.models.image, audio: client.models.audio }))
  }
  creationDiagnostics(driver: NativeDriver) {
    return new CreationDiagnostics(driver, this.reportCreationFailure)
  }
  async peerVersion(id: keyof typeof nativeProviders, workspace: string) {
    if (!this.enabled(id) || this.closed) return null
    if (!this.managers.has(id) || !this.identities.has(id)) await this.manager(id).get(false, false, false)
    const instance = this.identities.get(id)
    if (!instance || !this.enabled(id) || this.closed) return null
    const dir = await this.directory(workspace)
    return JSON.stringify([instance, dir.identity])
  }
  async createPeer(c: Extract<Command, { action: 'create' }>, intent: string, validate: () => void,
    selection?: { modelId?: string; effort?: string; expected: NonNullable<ReturnType<typeof resolveInitialNativeModel>> },
    trace?: CreationDiagnostics) {
    return this.create(c, validate, { intent, selection, trace })
  }
  private async create(c: Extract<Command, { action: 'create' }>, validate?: () => void,
    peer?: { intent: string; trace?: CreationDiagnostics; selection?: { modelId?: string; effort?: string; expected: NonNullable<ReturnType<typeof resolveInitialNativeModel>> } }) {
    const { driverId, workspace, title, approval = 'confirm' } = c.input
    if (title !== undefined && (typeof title !== 'string' || title.trim().length > 200)) throw new Error()
    const id = driver(driverId)
    if (!supportsApprovalMode(id, approval)) throw new Error('无效的会话权限')
    if (this.closed || !this.enabled(id) || this.deleting.has(c.id) || this.configuring.has(c.id)) throw new Error()
    if (!str(workspace).trim() || !/^[a-f0-9-]{36}$/.test(str(c.id)) ||
        this.starting.has(c.id) || this.store.has(c.id)) throw new Error()
    this.starting.add(c.id)
    const trace = peer?.trace
    trace?.enter('workspace')
    let nativeAttempted = false
    let stage: keyof typeof creationFailures = 'workspace_unavailable'
    let client: NativeDriverClient | undefined
    try {
      const instance = this.identities.get(id)
      const dir = await this.directory(workspace)
      stage = 'client_unavailable'
      trace?.enter('client_connect')
      validate?.()
      if (!instance || this.closed || this.identities.get(id) !== instance) throw new Error()
      const warm = this.take(id)
      client = warm ?? this.client(id)
      if (warm) await client.verify(instance)
      else if ((await client.probe(false, dir.path)).instance !== instance) throw new Error()
      validate?.()
      if (this.closed || this.identities.get(id) !== instance) throw new Error()
      const defer = client.deferCreation
      const initial = peer?.selection
      stage = 'model_catalog_unavailable'
      trace?.enter('model_catalog')
      const choices = initial || defer ? await this.draftModels(client) : undefined
      const model = initial && resolveInitialNativeModel(id, choices!, initial.modelId, initial.effort)
      // 显示名可能本地化或重复，授权绑定完整模型 ID 和档位。
      stage = 'model_selection_changed'
      trace?.enter('model_selection')
      if (initial && (!model || model.model !== initial.expected.model || model.effort !== initial.expected.effort ||
          model.displayEffort !== initial.expected.displayEffort)) throw new Error('原生模型目录已变化')
      stage = 'client_unavailable'
      trace?.enter('binding')
      validate?.()
      if (this.closed || this.identities.get(id) !== instance) throw new Error()
      nativeAttempted = !defer
      if (nativeAttempted) trace?.enter('native_create')
      const created = defer ? undefined : await client.create(dir.path, undefined, title?.trim())
      const native = created ? created.session.ref.nativeSessionId : 'draft:' + c.id
      const models = defer ? choices! : client.models.options.length ? client.models.options : choices ?? []
      stage = 'workspace_unavailable'
      trace?.enter('workspace')
      const verified = await this.directory(workspace)
      validate?.()
      if (
        this.closed ||
        this.identities.get(id) !== instance ||
        verified.path !== dir.path ||
        verified.identity !== dir.identity
      )
        throw new Error()
      stage = 'creation_failed'
      trace?.enter('local_save')
      const b = this.store.create(
        {
          instance,
          driver: id,
          directory: workspace,
          workspace: dir.path,
          identity: dir.identity,
          native,
          title: created?.title ?? title?.trim() ?? '',
        },
        c.id,
        peer ? { creationIntent: peer.intent, ...(model && { model: model.model, effort: model.effort }) } : undefined,
        approval,
      )
      if (!peer && c.input.approval) this.discovery.cache.save(id, { lastApproval: approval })
      const detail = {
        ...this.view(b),
        models,
        commands: client.availableCommands,
        effort: model ? model.effort : client.models.effort,
        selectedModelId: b.model ?? client.models.current,
      }
      this.cache.set(b.id, detail)
      // 工具创建没有输入栏的本地回填，未首发的会话也要通知已打开的列表。
      if (peer) this.changed(b.id, 'created', 1, this.store.generation)
      return detail
    } catch (error) {
      trace?.capture(error, client?.probeTransportFailure)
      if (peer && !nativeAttempted && !this.closed && !this.store.has(c.id)) throw new PeerCreationNotStarted(stage)
      throw error
    } finally {
      if (client) this.release(client)
      this.starting.delete(c.id)
      this.parkDetail(c.id)
    }
  }
  // 同轮只有输入栏写入的下一轮偏好可以推进版本，撤权和身份变化仍会使旧授权失效。
  validRunRevision(source: Binding, current: Binding) {
    if (source.revision === current.revision) return true
    const live = this.active.get(source.id)
    return live && live.delivery === source.latest && live.initialRevision === source.revision &&
      live.preferenceRevision === current.revision
  }
  private preferenceRun(b: Binding) {
    const live = this.active.get(b.id)
    if (b.intent || b.state === 'unknown' || this.restoring.has(b.id) || this.deleting.has(b.id) ||
        this.configuring.has(b.id) || !this.connected(b) || (blocked(b.state) && !live) ||
        (live && (live.workspace || live.delivery !== b.latest || live.preferenceRevision !== b.revision))) throw new Error()
    return live
  }
  // 会话历史与等待续跑仅允许内置咕咕走主人确认，不能经外部 MCP 互相批复。
  requiresLocalApproval(id: string, ownerRoute = false) {
    const scope = this.active.get(id)?.toolGate?.scope
    return scope === 'local' || (scope === 'owner' && !ownerRoute)
  }
  private toolRun(source: Binding) {
    const live = this.active.get(source.id)
    const view = this.cache.get(source.id)
    const current = this.store.get(source.id)
    if (!live || !view || !live.sent || live.stop || !this.connected(current) ||
        current.latest !== source.latest || live.delivery !== source.latest ||
        !this.validRunRevision(source, current) || !source.mcpGeneration || current.mcpGeneration !== source.mcpGeneration ||
        !['recorded', 'running'].includes(current.state) || view.pendingInteraction) return
    return { live, view }
  }

  canSendFromTool(source: Binding): boolean {
    return this.toolRun(source) !== undefined
  }

  async approveTool(source: Binding, target: string, message: string, kind: 'detail' | 'settings' | 'write' | 'history' | 'wake', force = false): Promise<boolean> {
    const run = this.toolRun(source)
    if (!run) return false
    const { live, view } = run
    const counter = live.client.permissions.mcp
    counter.requests++
    if (!force && live.approval !== 'confirm') {
      counter.finish('auto_allowed')
      return true
    }
    const requestId = randomUUID()
    let resolve!: (value: boolean) => void
    const pending = new Promise<boolean>((done) => { resolve = done })
    const timer = setTimeout(() => {
      if (live.toolGate?.requestId !== requestId) return
      live.toolGate.settle()
      view.lastError = expiredInteraction
      this.commit(source, live, 'running')
    }, 120000)
    timer.unref()
    live.toolGate = {
      requestId, scope: kind === 'history' || kind === 'wake' ? 'owner' : 'local',
      settle(allowed) {
        clearTimeout(timer)
        live.toolGate = undefined
        counter.finish(allowed === undefined ? 'expired' : allowed ? 'allowed' : 'denied')
        resolve(allowed === true)
      },
    }
    view.pendingInteraction = {
      requestId, deliveryId: live.delivery, kind: 'permission',
      title: { history: '允许外部智能体读取会话历史？', wake: '允许等待结束后续跑？', write: '允许外部智能体修改咕咕数据？', detail: '允许外部智能体读取详情？', settings: '允许修改会话设置？' }[kind],
      description: target, target: message, createdAt: now(),
      options: [
        {id: 'deny', kind: 'deny', label: '拒绝'},
        {id: 'allow', kind: 'allow_once', label: '仅本次允许'},
      ],
    }
    this.commit(source, live, 'waiting', undefined, requestId)
    return pending
  }

  private async rename(b: Binding, title: string, revalidate?: () => void) {
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 200) throw new Error()
    const instance = this.identities.get(b.driver)
    const validate = () => {
      revalidate?.()
      if (this.identities.get(b.driver) !== instance) throw new Error()
      if (this.closed || this.deleting.has(b.id) || this.restoring.has(b.id)) throw new Error()
      const current = this.store.get(b.id)
      if (current.native !== b.native || current.instance !== b.instance || current.identity !== b.identity ||
          current.title !== b.title || !this.catalog.visible(current)) throw new Error()
    }
    validate()
    const live = this.active.get(b.id)
    const local = !(live?.client.canRename || this.managers.get(b.driver)?.snapshot?.client?.canRename ||
      NativeDriverClient.nativeRename(b.driver))
    let client: NativeDriverClient | undefined
    this.configuring.add(b.id)
    try {
      if (!local && !draftSession(b) && !live) {
        if ((instance && instance !== b.instance) || blocked(b.state) || b.intent) throw new Error()
        const workspace = await this.root(b)
        client = this.client(b.driver)
        const info = await client.probe(false, workspace, true)
        if (info.instance !== b.instance) throw new Error()
        validate()
        title = await client.renameSession(ref(b), workspace, title.trim(), validate)
        await client.verify(b.instance)
        await this.root(b)
        validate()
      }
      this.store.rename(b.id, title)
      if (live && !local) live.syncTitle = true
      const detail = this.view(this.store.get(b.id))
      const cached = this.cache.get(b.id)
      detail.titleSync = local ? 'local' : client ? 'synced' : 'pending'
      if (cached) {
        cached.title = detail.title
        cached.titleSync = detail.titleSync
      }
      this.changed(b.id, randomUUID(), 1, this.store.generation)
      return detail
    } finally {
      if (client) this.release(client)
      this.configuring.delete(b.id)
    }
  }
  renameSession(b: Binding, title: string, revalidate?: () => void) {
    return this.rename(b, title, revalidate)
  }
  /** 返回当前在线且支持 usage 采集的驱动列表；不以 showUsage 或已有快照作为前提。 */
  usageDrivers(): NativeDriver[] {
    const out: NativeDriver[] = []
    for (const id of nativeDrivers) {
      if (nativeProviders[id].usageInterval <= 0) continue
      this.idleManagers.peek(id)
      if (this.managers.get(id)?.snapshot?.status.state === 'available') out.push(id)
    }
    return out
  }
  /** 只读缓存快照（仅调用 manager.usage(false)，禁止 force 刷新），严格区分 ok / pending / unavailable / unsupported。 */
  readUsage(requested?: string | string[]) {
    const targets = requested === undefined
      ? this.usageDrivers()
      : [...new Set(Array.isArray(requested) ? requested : [requested])]
    const items = targets.map(id => {
      if (!Object.hasOwn(nativeProviders, id)) return { driver: id, status: 'unsupported' as const }
      const native = id as NativeDriver
      if (nativeProviders[native].usageInterval <= 0) return { driver: id, status: 'unsupported' as const }
      this.idleManagers.peek(native)
      const manager = this.managers.get(native)
      if (!manager || manager.snapshot?.status.state !== 'available') {
        return { driver: id, status: 'unavailable' as const }
      }
      const snap = manager.usage(false)
      if (snap?.usage) {
        return {
          driver: id,
          status: 'ok' as const,
          usage: snap.usage,
          ...(snap.updatedAt !== undefined ? { updated_at: new Date(snap.updatedAt).toISOString() } : {}),
          expired: snap.expired,
          refreshing: snap.refreshing,
          failed: snap.failed,
        }
      }
      return {
        driver: id,
        status: 'pending' as const,
        refreshing: snap?.refreshing ?? true,
        ...(snap?.failed ? { failed: true } : {}),
        message: '正在刷新，请稍后重试',
      }
    })
    return { items }
  }
  applySessionApproval(b: Binding, mode: ApprovalMode, request: string, value: string) {
    if (this.closed || this.deleting.has(b.id) || this.configuring.has(b.id) ||
        !this.connected(b) || !supportsApprovalMode(b.driver, mode)) throw new Error()
    const live = this.preferenceRun(b)
    this.store.applySessionApproval(b, mode, request, value)
    if (live) live.preferenceRevision = b.revision + 1
    this.changed(b.id, 'approval', b.revision + 1, this.store.generation)
  }
  async invoke(c: Command, revalidate?: () => void, origin?: MessageOrigin) {
    if (this.closed || !c || typeof c !== 'object') throw new Error()
    if ('id' in c && this.deleting.has(c.id)) throw new Error()
    if ('id' in c && this.configuring.has(c.id) && c.action !== 'read') throw new Error()
    if ('id' in c && c.action !== 'create' && !this.visible(this.store.get(c.id)))
      throw new Error('会话已归档')
    if (c.action === 'probe' && c.cached) {
      const id = driver(c.driverId)
      this.idleManagers.peek(id)
      const prefs = this.discovery.cache.read(id)
      const manager = this.managers.get(id)
      return { ...(manager?.snapshot?.status ?? { ...connectionStatus(id), state: 'unchecked' }),
        enabled: prefs.enabled !== false, showUsage: prefs.showUsage !== false, lastApproval: prefs.lastApproval,
        customLocation: !!prefs.preferred, usageState: manager?.usageState, mcpEnabled: this.store.mcpEnabled(id) }
    }
    if (c.action === 'usage' && !c.force) {
      this.idleManagers.peek(c.driverId)
      return this.managers.get(driver(c.driverId))?.usage(false)
    }
    const key = 'id' in c ? c.id : undefined
    const id = c.action === 'create' ? driver(c.input.driverId) : 'driverId' in c ? driver(c.driverId) :
      key ? this.store.get(key).driver : undefined
    if (!id) return this.executeCommand(c, revalidate, origin)
    this.idleManagers.take(id)
    if (key) this.cache.acquire(key)
    const keys = key ? [id, key] : [id]
    for (const name of keys) this.uses.set(name, (this.uses.get(name) ?? 0) + 1)
    try {
      if (key && !this.cache.has(key) && this.cache.preview(key) &&
          ['model', 'approval', 'historyReference', 'viewedImage', 'workspace', 'respond'].includes(c.action)) {
        await this.read(this.store.get(key))
        revalidate?.()
      }
      const result = await this.executeCommand(c, revalidate, origin)
      if (key && id === 'codex' && result && typeof result === 'object' && 'messages' in result &&
          'pendingInteraction' in result) {
        const current = this.store.get(key)
        const answerDelivery = current.latest ? this.store.questions.delivery(key, current.latest) : undefined
        const pendingInteraction = result.pendingInteraction && this.store.pendingRequest(result.pendingInteraction.deliveryId, result.pendingInteraction.requestId)
          ? result.pendingInteraction : this.asyncPending(current) ?? null
        return { ...result, answerDelivery, pendingInteraction, hasPendingInteraction: !!pendingInteraction,
          messages: result.messages.filter(m => !m.asyncQuestion) }
      }
      return result
    } finally {
      for (const name of keys) {
        const count = this.uses.get(name)! - 1
        if (count) this.uses.set(name, count)
        else this.uses.delete(name)
      }
      if (key) this.parkDetail(key)
      if (!this.closed && !this.uses.has(id) && this.managers.has(id)) {
        this.idleManagers.park(id, id)
        if (this.pressure >= 2) this.idleManagers.discard(id)
      }
    }
  }

  private async executeCommand(c: Command, revalidate?: () => void, origin?: MessageOrigin) {
    switch (c.action) {
      case 'configure':
      case 'signOut':
        return this.configure(c, revalidate)
      case 'models': {
        const id = driver(c.driverId)
        const manager = this.manager(id)
        const cached = this.sessionModels(id)
        if (cached) return cached
        const snapshot = await manager.get()
        if (!snapshot?.client) throw new Error()
        const choices = await snapshot.client.listModels()
        revalidate?.()
        if (this.closed || manager.snapshot !== snapshot) throw new Error()
        return choices
      }
      case 'usage': {
        const manager = this.manager(driver(c.driverId))
        await manager.get()
        return manager.usage(true)
      }
      case 'probe': {
        const id = driver(c.driverId)
        const prefs = this.discovery.cache.read(id)
        const options = { enabled: prefs.enabled !== false, showUsage: prefs.showUsage !== false }
        if (!options.enabled) return { ...connectionStatus(id), ...options, state: 'installed' }
        const login = (nativeProviders[id].activation === 'manual' || id === 'minimax') && c.login === true
        const { status, instance } = await this.manager(id).get(login || c.force === true, false, login)
        if (!this.closed && c.force && instance && status.version) this.pool.warm(id, instance, status.version)
        return { ...status, ...options, lastApproval: this.discovery.cache.read(id).lastApproval, customLocation: !!this.discovery.cache.read(id).preferred, usageState: this.manager(id).usageState, mcpEnabled: this.store.mcpEnabled(id) }
      }
      case 'catalog':
        return this.syncCatalog(driver(c.driverId), c.force === true, revalidate)
      case 'list':
        return this.visibleBindings().map((b) => {
          const { messages, pendingInteraction, lastError, ...summary } = this.view(b, true)
          return summary
        })
      case 'create':
        return this.create(c, revalidate)
      case 'workspace':
        return this.switchWorkspace(c, revalidate)
      case 'historyReference': {
        const message = this.cache.get(c.id)?.messages.find(item => item.id === c.message && item.role === 'user')
        const reference = message?.references?.find(item => item.id === c.reference)
        const location = reference && this.historyLocations.get(reference)
        if (!location) return null
        if (typeof location !== 'string') {
          // 旧版没有保存活动编号，只有完整快照唯一匹配才允许跳转。
          const matches = (await this.calendar?.() ?? []).filter(item =>
            item.title === location.title && item.date === location.date && item.time === location.time &&
            item.endTime === location.endTime && item.description === location.description)
          revalidate?.()
          return matches.length === 1 ? String(matches[0]!.id) : null
        }
        const target = await this.resolveHistoryFile?.(location)
        revalidate?.()
        return target?.kind === reference.type ? target.id : null
      }
      case 'viewedImage': {
        const b = this.store.get(c.id)
        const imageMime: Readonly<Record<string, string>> = {
          png: 'image/png',
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          gif: 'image/gif',
          webp: 'image/webp',
          bmp: 'image/bmp',
          avif: 'image/avif',
        }
        const requested = typeof c.path === 'string' ? c.path.trim() : ''
        if (!requested || /[\r\n]/u.test(requested)) return null
        const matched = this.cache.get(b.id)?.messages.some(message =>
          message.tools?.some(tool => {
            if (tool.status !== 'completed') return false
            const isGenAction = (tool.serverName === 'gugu' && tool.businessToolName === 'generate_image')
              || (!tool.serverName && (tool.action === 'generate_image' || tool.title === 'imageGeneration'))
            if (isGenAction) {
              const summary = tool.summary?.trim() ?? ''
              const tagged = /^\[value\](.+)$/mu.exec(summary)?.[1]?.trim()
              const out = (tagged ?? summary).replace(/^(['"])(.*)\1$/u, '$2').trim()
              return out === requested
            }
            const isImageAction = tool.action === 'image' || tool.title === 'imageView'
            const isReadAction = tool.action === 'read' || (tool.toolName ?? tool.title) === 'read_file' || tool.toolName === 'read'
            if (!isImageAction && !isReadAction) return false
            const raw = tool.input?.trim().replace(/^(['"])(.*)\1$/u, '$2').trim()
            return raw === requested
          }))
        if (!matched) return null
        const ext = /\.([a-z0-9]+)$/iu.exec(requested)?.[1]?.toLowerCase()
        const mimeType = ext ? imageMime[ext] : undefined
        if (!mimeType) return null
        try {
          const info = await stat(requested)
          revalidate?.()
          if (!info.isFile() || info.size <= 0 || info.size > 25 * 1024 * 1024) return null
          const data = await readFile(requested)
          revalidate?.()
          return { mimeType, data: data.toString('base64') }
        } catch {
          return null
        }
      }
      case 'queueMedia': {
        const media = this.store.queueMedia(c.id, c.key, c.version, c.index)
        return media ?? null
      }
      case 'queueTake': {
        if (origin) throw new Error()
        revalidate?.()
        const taken = this.store.takeQueue(c.id, c.key, c.version)
        if (!taken) return null
        this.queueChanged(c.id)
        return taken
      }
      case 'read':
      case 'reconcile':
        return this.read(this.store.get(c.id), c.action === 'reconcile')
      case 'approval':
      case 'model': {
        const b = this.store.get(c.id)
        const live = this.preferenceRun(b)
        const detail = this.cache.get(b.id)
        revalidate?.()
        if (c.action === 'approval') {
          if (c.revision !== b.revision || !supportsApprovalMode(b.driver, c.mode)) throw new Error()
          this.store.setApproval(b.id, c.mode, c.revision)
          this.discovery.cache.save(b.driver, { lastApproval: c.mode })
        } else {
          if (!detail?.models?.length) throw new Error()
          const model = detail.models.find(m => m.id === c.model)
          if (!model || (c.effort !== undefined && !model.efforts?.includes(c.effort))) throw new Error()
          const effort = c.effort ?? (c.model !== b.model ? this.store.preference(c.id, c.model) : undefined)
          this.store.selectModel(c.id, c.model, effort, undefined, live?.delivery)
          detail.effort = effort
        }
        const current = this.store.get(b.id)
        if (live) live.preferenceRevision = current.revision
        this.changed(b.id, c.action, current.revision, this.store.generation)
        return this.view(current)
      }
      case 'mcp': {
        const id = driver(c.driverId)
        if (typeof c.enabled !== 'boolean' || (c.enabled && !this.identities.has(id))) throw new Error()
        revalidate?.()
        this.store.setMcp(id, c.enabled)
        this.pool.discard(id)
        if (!c.enabled) {
          for (const [key, live] of this.active) {
            if (live.client.driver === id && live.toolGate) this.commit(this.store.get(key), live, 'running')
          }
        }
        this.changed('connection:' + id, randomUUID(), 1, this.store.generation)
        return c.enabled
      }
      case 'rename':
        return this.rename(this.store.get(c.id), c.title, revalidate)
      case 'removeLocal': {
        // 独立确认只移除本账号的静止绑定，不探测、不恢复、不删除原生会话。
        if (c.confirmed !== true) throw new Error()
        const restoring = this.restoring.get(c.id)
        if (restoring) await restoring
        revalidate?.()
        if (this.closed || this.deleting.has(c.id) || this.active.has(c.id) ||
            this.restoring.has(c.id) || this.configuring.has(c.id)) throw new Error()
        const b = this.store.get(c.id)
        if (b.number + 2147483647 !== c.sessionNumber || b.updated !== c.updatedAt ||
            blocked(b.state) || b.intent || !this.catalog.visible(b)) throw new Error()
        this.removeBinding(b, false)
        this.changed(b.id, 'removed', 1, this.store.generation)
        return { status: 'removed' }
      }
      case 'delete': {
        if (c.confirmed !== true) throw new Error()
        const restoring = this.restoring.get(c.id)
        if (restoring) await restoring
        if (this.closed || this.deleting.has(c.id)) throw new Error()
        const b = this.store.get(c.id)
        if (!draftSession(b) && !nativeProviders[b.driver].nativeDelete &&
            !this.managers.get(b.driver)?.snapshot?.client?.canDelete) throw new Error()
        const missingOnly = c.missingOnly === true || b.state === 'unknown' || !!b.intent
        const validate = () => {
          revalidate?.()
          const current = this.store.get(b.id)
          if (
            this.closed ||
            this.restoring.has(b.id) ||
            this.active.has(b.id) ||
            this.configuring.has(b.id) ||
            (blocked(current.state) && current.state !== 'unknown') ||
            current.state !== b.state ||
            current.intent !== b.intent ||
            current.latest !== b.latest ||
            current.native !== b.native ||
            current.instance !== b.instance
          )
            throw new Error()
        }
        validate()
        if (draftSession(b) && !missingOnly) {
          this.removeBinding(b, false)
          return
        }
        const client = this.client(b.driver)
        this.deleting.add(b.id)
        try {
          const workspace = b.driver === 'workbuddy' ? await this.root(b) : undefined
          const info = workspace ? await client.probe(false, workspace, true) : await client.probe()
          if (info.instance !== b.instance) throw new Error()
          if (workspace) await client.deleteSession(ref(b), validate, missingOnly, workspace)
          else if (missingOnly) await client.deleteSession(ref(b), validate, true)
          else if (b.driver === 'dsh') await client.deleteSession(ref(b), validate, false, await this.root(b))
          else await client.deleteSession(ref(b), validate)
          validate()
          this.removeBinding(b, missingOnly)
          return
        } catch (error) {
          if (error instanceof WriterBusy) return { status: missingOnly ? 'pending' : 'writer_busy' }
          throw error
        } finally {
          this.deleting.delete(b.id)
          this.release(client)
        }
      }
      case 'queue': {
        if (origin || !c.change || typeof c.change !== 'object') throw new Error()
        revalidate?.()
        if (c.change.kind === 'steer') await this.steer(c.id, c.change, revalidate)
        else this.store.changeQueue(c.id, c.change)
        this.queueChanged(c.id)
        if (c.change.kind !== 'hold' && c.change.kind !== 'steer') await this.drain(c.id)
        return this.view(this.store.get(c.id))
      }
      case 'send':
        this.pendingSends++
        try { return await this.send(c, revalidate, origin) }
        finally { this.pendingSends-- }
      case 'respond':
      case 'cancel': {
        const b = this.store.get(c.id)
        const live = this.active.get(b.id)
        if (c.action === 'respond' && b.driver === 'codex') {
          const card = this.asyncPending(b)
          if (card && card.requestId === c.requestId) {
            if (origin) throw new Error()
            const reply = asyncReply(card, c.payload)
            if (live && b.state === 'running') {
              await this.steer(b.id, { delivery: card.deliveryId, reply, clientId: card.requestId }, revalidate)
              return this.view(this.store.get(b.id))
            }
            this.pendingSends++
            try {
              return await this.send({ action: 'send', id: b.id, clientId: card.requestId,
                directoryId: b.directory, text: reply.text }, revalidate, undefined, undefined, undefined, reply)
            } finally { this.pendingSends-- }
          }
        }
        if (!live || live.delivery !== b.latest || live.stop) throw new Error()
        if (c.action === 'respond') {
          const card = this.cache.get(b.id)?.pendingInteraction
          if (!card || card.requestId !== c.requestId || b.state !== 'waiting') throw new Error()
          const record = validateCardAnswer(card, c.payload)
          revalidate?.()
          this.store.consume(live.delivery, c.requestId)
          if (live.toolGate?.requestId === c.requestId) {
            this.store.questions.settle(b.id, c.requestId, 'confirmed')
            live.toolGate.settle(c.payload.optionId === 'allow')
            this.commit(b, live, 'running')
            return this.view(this.store.get(b.id))
          }
          try {
            const pending = live.client.respond(c.requestId, c.payload)
            if (pending) {
              live.answering = pending
              try { await pending } finally { live.answering = undefined }
            }
            this.store.questions.settle(b.id, c.requestId, 'submitted')
            const cached = this.cache.get(b.id)
            if (cached && record?.length && this.active.get(b.id) === live) {
              cached.messages = [...cached.messages, {
                id: c.requestId, role: 'user', text: '', questionRecord: { items: record }, createdAt: now(),
              }]
              if (card.answerGroup) live.lastChoice = { group: card.answerGroup.id, requestId: c.requestId }
            }
          } catch {
            live.client.close()
            throw new Error()
          }
        } else {
          revalidate?.()
          if (!isExternalRunActive(b.state)) throw new Error()
          live.stop = true
          this.commit(b, live, 'stopping')
          if (live.sent && b.run) await live.client.cancel(ref(b)).catch(() => live.client.close())
        }
        return this.view(this.store.get(b.id))
      }
      default:
        throw new Error()
    }
  }
  private readonly draining = new Set<string>()
  private readonly steering = new Set<string>()
  private queueChanged(id: string) {
    if (!this.closed) this.changed(id, randomUUID(), 1, this.store.generation)
  }
  private async paths(references?: string[]) {
    const ids = references ?? []
    if (!Array.isArray(ids) || ids.length > 50) throw new Error()
    return Promise.all(
      [...new Set(ids)].map(async (id) => {
        if (typeof id !== 'string' || (!id.startsWith('drop-') && !id.startsWith('library:'))) throw new Error()
        const file = await this.resolveDrop?.(id)
        if (!file) throw new Error()
        const type: 'file' | 'folder' = file.type === 'folder' ? 'folder' : 'file'
        return { id, type, path: file.path }
      }),
    )
  }
  private async drain(id: string) {
    if (this.closed || this.active.has(id) || this.draining.has(id) || this.steering.has(id) || !this.store.has(id)) return
    this.draining.add(id)
    try {
      this.validateHost?.()
      const b = this.store.get(id)
      if (blocked(b.state) || b.intent || !this.visible(b) || this.deleting.has(id)) return
      const next = this.store.next(id)
      if (!next) return
      await this.send({ action: 'send', id, directoryId: b.directory, clientId: next.clientId,
        text: next.text, files: next.files, references: next.references }, this.validateHost, undefined, next)
    } catch {
      // 附件引用失效、目录或投递条件变化时保留队首，等待用户处理。
      if (!this.closed && this.store.has(id)) {
        this.store.pause(id)
        this.queueChanged(id)
      }
    } finally {
      this.draining.delete(id)
      this.parkDetail(id)
    }
  }
  private async steer(id: string, change: Extract<QueueChange, { kind: 'steer' }> |
    { delivery: string; reply: ReturnType<typeof asyncReply>; clientId: string }, validate?: () => void) {
    const live = this.active.get(id)
    const b = this.store.get(id)
    if (b.driver !== 'codex' || !live || !b.run || live.delivery !== change.delivery ||
        this.steering.has(id) || b.state !== 'running') throw new Error()
    this.steering.add(id)
    try {
      const direct = 'kind' in change ? undefined : change
      const item = 'kind' in change ? this.store.next(id, change) :
        { clientId: change.clientId, text: change.reply.text, files: [], references: [] }
      if (!item) throw new Error()
      const paths = await this.paths(item.references)
      await this.root(b)
      const current = this.view(b)
      const model = current.models?.find(m => m.id === current.selectedModelId)
      const outgoing = outgoingTurn(item.text, paths)
      const input = promptInput(outgoing.body, item.files, model)
      const display = displayContent(promptInput(item.text, item.files, model))
      validate?.()
      if (this.closed || this.active.get(id) !== live || live.stop || !this.connected(b)) throw new Error()
      if (direct) {
        const current = this.store.get(id)
        if (current.run !== b.run || current.revision !== b.revision ||
            this.asyncPending(current)?.requestId !== direct.clientId) throw new Error()
      }
      const claim = 'key' in item ? item : item.clientId
      this.store.claimSteer(id, live.delivery, claim, fingerprint(JSON.stringify(input)), outgoing.source)
      try {
        await live.client.steer(ref(b), b.run, input)
      } catch (error) {
        if (!this.closed) this.store.settleSteer(id, claim, error instanceof Rejected ? 'rejected' : 'unknown')
        throw error
      }
      if (this.closed) return
      this.store.settleSteer(id, claim, 'accepted')
      const view = this.cache.get(id)
      if (view) view.messages = [...view.messages, { id: item.clientId, role: 'user', ...display,
        ...displayTurn(display.text, paths.map(({ type, id, path }) => ({ type, id: id.replace(/^library:/, ''), label: referenceLabel(path) }))),
        ...(direct && answerDisplay(direct.reply)),
        createdAt: now() }]
    } finally {
      this.steering.delete(id)
      this.queueChanged(id)
      void this.drain(id)
    }
  }
  async resumeWait(wait: ExternalWait, result: string, validate: () => void) {
    const text = '智能体等待回执\n' + result
    return this.send({ action: 'send', id: wait.session, clientId: wait.id, text }, validate, undefined, undefined, wait)
  }
  private async send(c: Extract<Command, {action: 'send'}>, revalidate?: () => void, origin?: MessageOrigin,
    queued?: QueuedSend, backgroundWait?: ExternalWait, reply?: ReturnType<typeof asyncReply>) {
    if (!/^[a-f0-9-]{36}$/.test(str(c.clientId))) throw new Error()
    // 来源只能由宿主的会话工具传入，拒绝界面冒充其他会话。
    if ('source' in c) throw new Error()
    const paths = await this.paths(c.references)
    const { body: text, source } = outgoingTurn(c.text, paths)
    const b = this.store.get(c.id)
    await this.read(b)
    if (this.deleting.has(b.id) || this.configuring.has(b.id) || !this.connected(b) ||
        (c.directoryId !== undefined && c.directoryId !== b.directory) ||
        this.store.get(b.id).revision !== b.revision)
      throw new Error()
    const current = this.view(this.store.get(b.id))
    if (reply && this.asyncPending(b)?.requestId !== c.clientId) throw new Error()
    if (current.lastError === missingWorkBuddyHistory || (!current.models?.length && current.lastError)) throw new Error()
    const model = current.models?.find((m) => m.id === current.selectedModelId)
    const displayInput = promptInput(c.text, c.files, model)
    revalidate?.()
    if (c.enqueue) {
      if (origin || queued || this.closed) throw new Error()
      if (paths.length) promptInput(text, c.files, model)
      const media = displayInput.filter((part): part is MediaContent => part.type === 'image' || part.type === 'audio')
      this.store.enqueue(b.id, c.clientId, c.text, media, [...new Set(c.references)])
      this.queueChanged(b.id)
      await this.drain(b.id)
      return this.view(this.store.get(b.id))
    }
    const sentAt = now()
    const body = origin
      ? agentMessagePolicy + '\n' + formatAgentMessageText({
          from_agent: origin.driverId, from_session_id: origin.sessionNumber,
          from_session_title: origin.sessionTitle, sent_at: sentAt, text,
        })
      : backgroundWait ? agentMessagePolicy + '\n[agent_wait_result]\n' + text : text
    const input = origin || source || paths.length || backgroundWait ? promptInput(body, c.files, model) : displayInput
    const delivery = this.store.record(
      b.id,
      c.clientId,
      fingerprint(
        // 保留摘要第二位的空值，确保已登记的普通消息和工具投递仍能去重。
        JSON.stringify([origin ? [text, c.files, origin.sessionNumber] : input, null, current.selectedModelId, current.effort, current.approval]),
      ),
      origin ? JSON.stringify({ origin, digest: fingerprint(body),
        intent: fingerprint(JSON.stringify([origin.driverId, origin.sessionNumber, c.text])) })
        : backgroundWait ? JSON.stringify({ background_wait: backgroundWait.id, digest: fingerprint(body) })
        : source ?? JSON.stringify({ digest: fingerprint(body), ...(reply && { question_reply: true, continuation: reply.continuation }) }),
      queued,
      backgroundWait,
      origin && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(c.clientId)
        ? c.clientId : undefined,
      !!reply && !!reply.continuation,
    )
    if (delivery) {
      const mcpEnabled = this.store.mcpEnabled(b.driver)
      const sessionScope = {
        driver: b.driver,
        instance: b.instance,
        workspace: b.directory,
        identity: b.identity,
        approval: current.approval ?? 'confirm',
        mcpEnabled,
        mcpGeneration: b.mcpGeneration ?? '',
      }
      const reused = !draftSession(b) ? this.pool.takeSession(b.id, sessionScope) : undefined
      if (reused) {
        reused.setAccess(this.accessFor?.(b.id))
        this.clients.add(reused)
      }
      const warm = !reused && current.approval === 'confirm' && !mcpEnabled ? this.take(b.driver) : undefined
      const live: Live = {
        persistentStartedAt: b.driver === 'codex' && current.effort === 'persistent' ? Date.now() : undefined,
        approval: b.approval,
        poolScope: sessionScope,
        initialRevision: b.revision,
        preferenceRevision: b.revision,
        firstTitle: b.unnamed && !origin && !reply ? shortTitle(c.text) : undefined,
        warm: !!warm,
        reused: !!reused,
        client: reused ?? warm ?? this.client(b.driver, current.approval, b.id),
        delivery,
        seq: 0,
        sent: false,
        stop: false,
      }
      this.active.set(b.id, live)
      this.approvals.set(b.id, { delivery, mode: live.approval, stats: live.client.permissions })
      const notice = backgroundWait ? waitNoticeDisplay(c.text) : undefined
      const detail = this.view(this.store.get(b.id))
      detail.messages = [
        ...detail.messages,
        {
          id: randomUUID(),
          role: 'user',
          ...displayContent(displayInput),
          ...(origin ? handoffDisplay(c.text)
            : displayTurn(c.text, paths.map(({ type, id, path }) => ({ type, id: id.replace(/^library:/, ''), label: referenceLabel(path) })))),
          ...(notice ? { notice } : {}),
          ...(reply && answerDisplay(reply)),
          createdAt: sentAt,
          handoffFrom: origin,
        },
      ]
      detail.lastError = undefined
      this.cache.set(b.id, detail)
      this.changed(b.id, delivery, live.seq, this.store.generation)
      void this.run(this.store.get(b.id), live, input, current.effort).catch(() =>
        this.release(live.client),
      )
    }
    return this.view(this.store.get(b.id))
  }
  private commit(b: Binding, live: Live, state: ExternalDeliveryState, run?: string, request?: string, failure?: RunFailure) {
    if (this.closed || this.active.get(b.id) !== live) return
    if (state !== 'waiting') live.toolGate?.settle()
    const workspace = !blocked(state) && live.workspace &&
      this.store.get(b.id).mcpGeneration === live.workspace.before.mcpGeneration ? live.workspace : undefined
    const title = state === 'completed' && live.firstTitle !== undefined
      ? shortTitle(live.client.suggestedTitle) || live.firstTitle : undefined
    const view = this.cache.get(b.id)
    this.store.advance(live.delivery, state, ++live.seq, run, request, workspace, title, failure, view?.pendingInteraction ?? undefined)
    if (view) {
      if (workspace) view.approval = 'confirm'
      view.state = state
      if (state !== 'waiting') view.pendingInteraction = null
      else if (request && view.lastError === expiredInteraction) view.lastError = undefined
      if (state === 'completed' && view.lastError === expiredInteraction) view.lastError = undefined
      if (!blocked(state) || state === 'unknown')
        for (const m of view.messages) {
          m.streaming = false
          if (m.tools) m.tools = m.tools.map((t) => settleTool(t, state === 'cancelled'))
        }
    }
    this.changed(b.id, live.delivery, live.seq, this.store.generation)
    if (state === 'waiting' || !isExternalRunActive(state)) this.onWaitChange?.(b.number + 2147483647)
  }
  private async run(b: Binding, live: Live, input: AgentContent[], effort?: string) {
    const { client } = live
    // 草稿绑定原生 ID 时会重读账本，投递参数仍使用入队快照。
    const model = b.model
    let startup = draftSession(b) ? this.creationDiagnostics(b.driver) : undefined
    startup?.enter('workspace')
    try {
      const path = await this.root(b)
      startup?.enter('client_connect')
      if (live.reused) await client.verify(b.instance)
      else if (live.warm) await client.verify(b.instance)
      else if ((await client.probe(false, path)).instance !== b.instance) throw new Error()
      client.onCommands = () => {
        const view = this.cache.get(b.id)
        if (!view || this.active.get(b.id) !== live) return
        view.commands = client.availableCommands
        this.changed(b.id, live.delivery, ++live.seq, this.store.generation)
      }
      client.onUsage = usage => {
        if (!this.closed) this.managers.get(b.driver)?.publishUsage(b.instance, usage)
      }
      if (draftSession(b)) {
        if (live.stop) return this.commit(b, live, 'cancelled')
        startup?.enter('native_create')
        const { session } = await client.create(path)
        startup?.enter('local_save')
        if (this.closed || this.active.get(b.id) !== live) return
        b = this.store.bindNative(b, session.ref.nativeSessionId)
        if (!b.unnamed) live.syncTitle = true
      } else if (!live.reused) {
        // 只重试明确被拒绝的恢复请求。开始投递后绝不重发。
        const delays = [300, 1000, 1500]
        for (;;) {
          try {
            await client.resume(ref(b), path)
            break
          } catch (error) {
            if (b.driver === 'minimax' && error instanceof MissingHistory && !this.store.hasCompletedDelivery(b.id)) {
              // MiniMax Code 在首轮消息发出前不会跨进程持久化空会话；重新创建并原地重绑。
              const { session } = await client.create(path)
              if (this.closed || this.active.get(b.id) !== live) return
              b = this.store.rebindEmptyNative(b, session.ref.nativeSessionId)
              if (!b.unnamed) live.syncTitle = true
              break
            }
            const delay = delays.shift()
            if (!(error instanceof WriterBusy) || b.driver !== 'codex' || !delay) throw error
            await new Promise(resolve => setTimeout(resolve, delay))
            if (this.closed || this.active.get(b.id) !== live) return
            if (live.stop) return this.commit(b, live, 'cancelled')
            await this.root(b)
            await client.verify(b.instance)
          }
        }
      }
      if (!this.connected(b)) throw new Error()
      // 只有重新加载的会话需要证明历史归属。保活连接已绑定同一原生会话，ACP 不会重放历史。
      if (b.driver === 'workbuddy' && !live.reused && this.store.hasCompletedDelivery(b.id))
        this.checkHistory(b, (await client.readMessages(ref(b))).items)
      startup?.enter('model_selection')
      if (model && model !== client.models.current) await client.selectModel(model)
      if (nativeProviders[b.driver].effort === 'config') {
        if (effort) await client.selectEffort(effort)
        const view = this.cache.get(b.id)
        if (view) {
          view.models = client.models.options
          if (live.initialRevision === live.preferenceRevision) view.effort = client.models.effort
        }
      }
      const detail = this.cache.get(b.id)
      if (detail && client.availableCommands) detail.commands = client.availableCommands
      if (detail?.draftSession) {
        detail.models = client.models.options
        detail.selectedModelId = client.models.current
        detail.draftSession = false
      }
      startup?.enter('workspace')
      await this.root(b)
      if (this.active.get(b.id) !== live) return
      if (live.stop) return this.commit(b, live, 'cancelled')
      startup?.enter('first_dispatch')
      live.sent = true
      const turn = await client.send(ref(b), input, effort)
      startup = undefined
      this.commit(b, live, live.stop ? 'stopping' : live.toolGate ? 'waiting' : 'running', turn.nativeRunId)
      if (live.stop) await client.cancel(ref(b)).catch(() => client.close())
      for await (const event of turn.events) {
        // 扩展问答可能先收到下一题或轮次结束，先等原回答确认并写入摘要。
        if (live.answering) await live.answering
        if (this.closed || this.active.get(b.id) !== live) return
        this.apply(b, live, event)
      }
      // 事件流结束却没有终态时，不能让已失去执行者的会话一直显示运行中。
      const state = this.cache.get(b.id)?.state
      if (state && blocked(state) && state !== 'unknown') this.commit(b, live, 'unknown')
    } catch (e) {
      if (this.closed || this.active.get(b.id) !== live) return
      if (startup && !live.stop) {
        startup.capture(e, client.probeTransportFailure)
        startup.fail('native_startup_failed')
      }
      const view = this.cache.get(b.id)
      if (view && e instanceof EmptyWorkBuddyHistory) {
        view.lastError = missingWorkBuddyHistory
        const message = view.messages.at(-1)
        if (message?.role === 'user') message.unsent = true
      } else if (view && e instanceof WriterBusy && !live.sent) {
        view.lastError = '消息未发送。Codex 仍持有此会话的写锁，释放后可重新发送。'
        const message = view.messages.at(-1)
        if (message?.role === 'user') message.unsent = true
      }
      const state = live.sent && !(e instanceof Rejected) ? 'unknown' : 'failed'
      const failure = e instanceof Rejected ? e.failure : classifyRunFailure(e)
      const known = state === 'failed' && failure.code !== 'internal_error' ? failure : undefined
      if (view && !view.lastError && e instanceof MissingHistory)
        view.lastError = '原生会话不存在或已被移除，请新建会话后继续。'
      if (view && !view.lastError && !known) view.lastError = '请求未能执行，请检查原生账号、目录授权及客户端版本。'
      this.commit(b, live, state, undefined, undefined, known)
    } finally {
      if (this.active.get(b.id) === live) this.active.delete(b.id)
      // 回合结束立即撤销本轮 MCP 代理权限；仅在正常完成且绑定仍有效时按空闲回收策略保活进程。
      client.setAccess(undefined)
      const latest = !this.closed && this.store.has(b.id) ? this.store.get(b.id) : undefined
      if (latest && !client.readHistory) this.cache.setReplayable(b.id, false)
      const state = this.cache.get(b.id)?.state
      if (
        latest &&
        !live.stop &&
        !live.workspace &&
        client.usable &&
        state === 'completed' &&
        !draftSession(latest) &&
        this.connected(latest) &&
        latest.approval === live.poolScope.approval &&
        (latest.mcpGeneration ?? '') === live.poolScope.mcpGeneration &&
        this.store.mcpEnabled(latest.driver) === live.poolScope.mcpEnabled
      ) {
        this.clients.delete(client)
        this.pool.parkSession(b.id, client, live.poolScope)
      } else {
        this.release(client)
      }
      // 草稿和运行中保留手动标题，写锁释放后仅同步元数据，绝不重发消息。
      if (live.syncTitle && !this.closed && this.store.has(b.id)) {
        const current = this.store.get(b.id)
        if (!draftSession(current) && current.latest === live.delivery && !current.unnamed) {
          try {
            await this.rename(current, current.title)
          } catch {
            const view = this.cache.get(b.id)
            if (!this.closed && view) {
              view.titleSync = 'failed'
              this.changed(b.id, live.delivery, ++live.seq, this.store.generation)
            }
          }
        }
      }
      this.parkDetail(b.id)
      if (!this.closed && this.store.has(b.id) && ['completed', 'cancelled'].includes(this.store.get(b.id).state))
        void this.drain(b.id)
      // 等待断开的客户端释放写锁。仅为本次断线补查一次，不重新投递。
      if (!this.closed && this.cache.get(b.id)?.state === 'unknown') {
        setTimeout(() => {
          if (this.closed || !this.store.has(b.id)) return
          const current = this.store.get(b.id)
          if (current.latest !== live.delivery || current.state !== 'unknown' || this.active.has(b.id)) return
          void this.read(current, true).then(detail => {
            if (!this.closed && detail.state !== 'unknown' && this.store.has(b.id) &&
                this.store.get(b.id).latest === live.delivery)
              this.changed(b.id, live.delivery, live.seq + 1, this.store.generation)
          }, () => { /* 会话删除或关闭后不再核对。 */ })
        }, 3000).unref()
      }
    }
  }
  private apply(b: Binding, live: Live, event: AgentRunEvent) {
    const view = this.cache.get(b.id)!
    let state: ExternalDeliveryState = live.stop
      ? 'stopping'
      : view.pendingInteraction
        ? 'waiting'
        : 'running'
    switch (event.type) {
      case 'message.delta':
      case 'message.completed': {
        const id = event.type === 'message.delta' ? event.messageId : event.message.id
        let msg = view.messages.find((m) => m.id === id)
        if (!msg) {
          msg = { id, role: 'assistant', text: '', createdAt: now() }
          view.messages = [...view.messages, msg]
        }
        if (event.type === 'message.delta') {
          msg.streaming = true
          msg.text += event.text
        } else {
          msg.streaming = false
          Object.assign(msg, displayContent(event.message.content))
          if (event.message.asyncQuestion) msg.asyncQuestion = event.message.asyncQuestion
          if (event.message.questionRecord) msg.questionRecord = event.message.questionRecord
        }
        break
      }
      case 'tool.updated': {
        const key = 'tool:' + live.delivery + ':' + event.toolId
        const card = view.messages.find((m) => m.id === key)
        const tool = mergeTool(event, card?.tools?.[0])
        const previous = view.messages.at(-1)
        if (!card && previous?.streaming) previous.streaming = false
        if (card) card.tools = [tool]
        else
          view.messages = [
            ...view.messages,
            { id: key, role: 'assistant', text: '', createdAt: now(), tools: [tool] },
          ]
        break
      }
      case 'permission.requested':
      case 'question.requested':
        if (live.stop || live.toolGate) {
          live.client.respond(event.interaction.requestId, {}, true)
          return
        }
        if (live.lastChoice && event.interaction.answerGroup?.selected &&
            live.lastChoice.group === event.interaction.answerGroup.id) {
          const previous = live.lastChoice.requestId
          view.messages = view.messages.filter(m => m.id !== previous)
        }
        live.lastChoice = undefined
        view.pendingInteraction = { ...event.interaction, deliveryId: live.delivery }
        return this.commit(b, live, 'waiting', undefined, event.interaction.requestId)
      case 'answer.confirmed':
        this.store.questions.settle(b.id, event.requestId, 'confirmed')
        break
      case 'interaction.closed':
        if (live.toolGate || view.pendingInteraction?.requestId !== event.requestId) return
        if (event.expired) {
          this.store.questions.settle(b.id, event.requestId, 'expired')
          view.lastError = expiredInteraction
        }
        state = live.stop ? 'stopping' : 'running'
        break
      case 'context.compaction':
        if (event.status === 'started') {
          view.compacting = true
        } else {
          view.compacting = false
          if (!view.messages.some(m => m.id === event.messageId)) {
            view.messages = [...view.messages, {
              id: event.messageId,
              role: 'context_compacted',
              text: '',
              createdAt: new Date().toISOString(),
            }]
          }
        }
        return this.commit(b, live, live.stop ? 'stopping' : 'running')
      case 'run.completed':
        view.compacting = false
        state = 'completed'
        break
      case 'run.cancelled':
        view.compacting = false
        state = 'cancelled'
        break
      case 'run.unknown':
        view.compacting = false
        state = 'unknown'
        break
      case 'run.failed':
        view.compacting = false
        return this.commit(b, live, 'failed', undefined, undefined,
          publicRunFailure(event.failure) ?? classifyRunFailure({ code: event.code, message: event.message }))
    }
    this.commit(b, live, state)
  }
}

export function publicNativeToolName(card: import('../shared/ui.js').ExternalToolCard) {
  const key = card.businessToolName ?? card.toolName ?? card.action ?? 'tool'
  return /^(read|write|edit|search|shell|execute|command|file|web|read_file|write_file|edit_file|run_command|agent_(list|read|create|wait|send|cancel|set|respond))$/.test(key) ? key : 'tool'
}

// 以投递和工具调用为单位合并重复卡片。原生 ID 可能包含用户数据，对外只给稳定指纹。
export function projectToolActivity(messages: readonly ExternalMessage[] | undefined, delivery: string | null) {
  const tools = []
  const seen = new Set<string>()
  let truncated = false
  scan: for (let i = (messages?.length ?? 0) - 1; i >= 0; i--) {
    const message = messages![i]!
    if (message.role === 'user') break
    if (!delivery || !message.id.startsWith('tool:' + delivery + ':')) continue
    for (const card of message.tools ?? []) {
      if (seen.has(card.toolId)) continue
      if (tools.length === 64) {
        truncated = true
        break scan
      }
      seen.add(card.toolId)
      const name = publicNativeToolName(card)
      const started_at = card.startedAt ?? message.createdAt
      const elapsed = Date.now() - Date.parse(started_at)
      tools.push({
        id: createHash('sha256').update(JSON.stringify([delivery, card.toolId])).digest('hex').slice(0, 24),
        name, label: name,
        status: card.status === 'completed' ? 'success' : card.status === 'failed' ? 'error' : card.status,
        started_at,
        elapsed_ms: card.durationMs ?? (card.status === 'running' && Number.isFinite(elapsed) ? Math.max(0, elapsed) : null),
      })
    }
  }
  const active = tools.filter(t => t.status === 'running')
  return {
    coverage: messages ? 'partial' : 'unavailable', active_count: active.length,
    truncated: truncated || active.length > 16,
    active_tools: active.slice(0, 16), recent_tools: tools.filter(t => t.status !== 'running').slice(0, 5),
  }
}

function answerDisplay({ items }: ReturnType<typeof asyncReply>) {
  return { text: items.map(i => i.answer).join('\n'), questionRecord: { items } }
}
