import { asyncQuestion, dynamicAnswer } from './codex/questions.js'
import { classifyRunFailure, type RunFailure } from '@gugu/model-gateway/run-failure'
import { authorizeAgy } from './acp/antigravity/index.js'
import { CodexHome, initializeCodex, LoginRequired, RecheckRequired } from '../codex-home.js'
import { codexCatalog, validNativeId, type Presence } from '../catalog.js'
import { openMcp, type McpBridge, type McpAccess } from '../mcp.js'
import { toolUpdate, mergeTool, toolIdentity, dshHistoryTool } from './tools.js'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { Discovery } from '../discovery/index.js'
import { nodeEntry } from '../discovery/executable.js'
export { Missing } from '../discovery/index.js'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { realpath } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { AgentDriver, ExternalSessionRef, Resolution } from '../../shared/contracts.js'
import { promptInput, nativeContent } from '../input.js'
import type { ApprovalMode, AgentContent, AgentMessage, AgentRunEvent } from '../../shared/ir.js'
import { codexUsage } from './usage.js'
import type { Answer, ExternalProbeStage, HarnessUsage, NativeDriver } from '../../shared/ui.js'
import { cliEnv, MissingHistory, object, Rejected, UnloadedThread, WriterBusy, rows, Rpc, str, type Frame } from '../rpc.js'
import { acpProviders, driverPermissionQuestion, type AcpProvider } from './acp/providers.js'
import { AcpClient, Unsupported } from './acp/client.js'
import { nativeProviders } from '../../shared/ui.js'
import { SessionModels } from './models.js'
import { PermissionStats, type Decision } from '../permissions.js'
import { bridgePermission, interaction } from './interaction.js'
import { acpInstance, fingerprint } from './acp/instance.js'

export { fingerprint }

// Codex 消息时间为毫秒，轮次时间为秒。ACP 回放可能完全没有消息时间。
export function historyMessageTime(item: Frame, turn?: Frame): string | undefined {
  if (turn) {
    const boundary = item.type === 'userMessage' ? turn.startedAt : turn.completedAt
    const times = [item.startedAtMs, item.completedAtMs, typeof boundary === 'number' ? boundary * 1000 : undefined]
    for (const ms of times) {
      if (typeof ms === 'number' && ms > 0 && Number.isFinite(new Date(ms).getTime()))
        return new Date(ms).toISOString()
    }
  } else {
    const raw = item.createdAt ?? item.timestamp ?? item.startedAtMs ?? item.completedAtMs
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      const ms = raw < 1e12 ? raw * 1000 : raw
      if (Number.isFinite(new Date(ms).getTime())) return new Date(ms).toISOString()
    }
    if (typeof raw === 'string' && raw.trim() && Number.isFinite(Date.parse(raw))) {
      return new Date(Date.parse(raw)).toISOString()
    }
  }
}

export { LoginRequired } from '../codex-home.js'
export { Unsupported }
export class NotActivated extends Error {}

// ACP 没有可查询的轮次号。只在独占客户端已退出且原生历史能唯一定位回复时放行后续对话。
export function acpReceipt(pid: number, session: string, text: string) {
  const nonce = randomUUID()
  return `acp:${pid}:${nonce}:${fingerprint(JSON.stringify([nonce, session, text]))}`
}

export function canResumeAcp(run: string, session: string, items: readonly AgentMessage[], restarted = false) {
  const match = /^acp:([1-9]\d{0,9}):([a-f0-9-]{36}):([a-f0-9]{64})$/u.exec(run)
  if (!match || Number(match[1]) > 2147483647) return false
  try {
    process.kill(Number(match[1]), 0)
    return false
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return false
  }
  // 重启后原客户端已退出即可继续会话，历史不完整也不推断执行成功。
  if (restarted) return true
  const users = items.filter(m => m.role === 'user')
  const matching = users.filter(m => m.content.length === 1 && m.content[0]?.type === 'text' &&
    fingerprint(JSON.stringify([match[2], session, m.content[0].text])) === match[3])
  if (matching.length !== 1 || matching[0] !== users.at(-1)) return false
  const reply = items.slice(items.lastIndexOf(matching[0]!) + 1)
  return reply.at(-1)?.role === 'assistant' &&
    reply.at(-1)!.content.some(c => c.type === 'text' && c.text.trim()) &&
    reply.every(m => !m.tools?.some(t => t.status === 'running' || t.status === 'unknown'))
}

function status(value: unknown): Resolution {
  switch (value) {
    case 'completed':
    case 'end_turn':
      return 'completed'
    case 'interrupted':
    case 'cancelled':
      return 'cancelled'
    case 'failed':
      return 'failed'
    default:
      return 'unknown'
  }
}

function idleCodexThread(thread: Frame) {
  const type = object(thread.status).type
  return type === 'idle' || (type !== 'active' && Array.isArray(thread.turns) &&
    thread.turns.every(turn => status(object(turn).status) !== 'unknown'))
}

class Stream {
  queue: AgentRunEvent[] = []
  wake?: () => void
  finished = false
  push(event: AgentRunEvent) {
    if (this.finished) return
    if (this.queue.length >= 1024) {
      this.queue.length = 0
      event = { type: 'run.unknown' }
    }
    this.queue.push(event)
    this.finished = event.type.startsWith('run.')
    this.wake?.()
  }
  async *read() {
    while (!this.finished || this.queue.length) {
      if (!this.queue.length)
        await new Promise<void>((resolve) => {
          this.wake = resolve
        })
      else yield this.queue.shift()!
    }
  }
}

export function codexPolicy(mode: ApprovalMode) {
  if (mode === 'full') return { approvalPolicy: 'never', sandbox: 'danger-full-access', approvalsReviewer: 'user' }
  if (mode === 'smart') return { approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'auto_review' }
  return { approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'user' }
}

// macOS 临时目录可同时以 /var 和 /private/var 出现。不同路径必须解析到同一目录。
export async function sameCodexDirectory(actual: string, expected: string) {
  if (!actual || !expected) return false
  if (actual === expected) return true
  if (!isAbsolute(actual) || !isAbsolute(expected)) return false
  try {
    const [left, right] = await Promise.all([realpath(actual), realpath(expected)])
    return resolve(left) === resolve(right)
  } catch {
    return false
  }
}

// 一个连接只服务一个原生会话及一次投递，断线后不会向新进程补发。
export class NativeDriverClient implements AgentDriver {
  readonly permissions = new PermissionStats()
  readonly models = new SessionModels()
  selectModel(id: string) {
    return this.models.select(this.rpc, this.acp, this.native, id)
  }
  async selectEffort(effort: string) {
    await this.models.selectEffort(this.rpc, this.native, effort)
  }
  private bridge?: McpBridge
  private rpc!: Rpc
  private instance = ''
  private binary = ''
  private authStamp = ''
  accountLabel?: string
  async signOut(instance: string) {
    if (this.driver !== 'antigravity') throw new Error()
    await this.verify(instance)
    await this.command(['logout'], 30000)
    const signedOut = await this.command(['login', '--status']).then(() => false,
      (error: NodeJS.ErrnoException) => Number(error.code) === 1)
    if (!signedOut) throw new Error('未确认退出登录')
    await this.activation?.remember(false)
  }
  private accountScope = ''
  private accountId = ''
  private seenRequests = new Set<string | number>()
  private started = false
  private native = ''
  suggestedTitle = ''
  private run = ''
  private readonly acp: boolean
  private protocol?: AcpClient
  private gateway?: ReturnType<NonNullable<AcpProvider['conversationGateway']>>
  get deferCreation() { return this.provider?.deferCreation === true }
  get canDelete() { return !!this.protocol?.canDelete || nativeProviders[this.driver].nativeDelete }
  private observedTools = new Set<string>()
  private toolScopes = new Map<string, string>()
  private get activation() {
    return this.driver === 'antigravity' ? this.discovery.profiles.login : this.provider?.activation
  }
  private get provider() { return this.driver === 'codex' ? undefined : acpProviders[this.driver] }
  get readHistory() { return !!this.provider?.history || (this.protocol?.replay ?? this.provider?.requireReplay ?? true) }
  private live?: Stream
  private closed = false
  private replay: AgentMessage[] = []
  private replayQuestion?: (update: Frame) => AgentMessage['questionRecord']
  private readonly replayTools = new Map<string, AgentMessage>()
  private readonly answerCalls = new Map<string, { requestId: string; answer: string }>()
  private pending?: {
    callId?: string
    id: unknown
    request: NonNullable<ReturnType<typeof interaction>>
    timer: NodeJS.Timeout
  }
  private nextQuestion?: { toolId: string; request: NonNullable<ReturnType<typeof interaction>> }
  private watchdog?: NodeJS.Timeout
  private early: Frame[] = []
  private message = ''
  constructor(
    readonly driver: NativeDriver,
    private mode: ApprovalMode = 'confirm',
    private access?: McpAccess,
    private codex?: CodexHome,
    private discovery = new Discovery(),
  ) {
    this.acp = nativeProviders[driver].protocol === 'acp'
  }
  onDisconnect?: () => void
  onUsage?: (value: HarnessUsage) => void

  // agy 每次枚举都会重新启动 CLI。只在本连接内复用成功的目录，重连即失效。
  private agyCatalogRead?: Promise<SessionModels['options']>
  private agyModels?: { until: number; choices: SessionModels['options'] }

  async listModels() {
    if (this.driver !== 'antigravity') return this.readModels()
    if (this.agyCatalogRead) return this.agyCatalogRead
    this.agyCatalogRead = this.readModels().finally(() => { this.agyCatalogRead = undefined })
    return this.agyCatalogRead
  }

  private async readModels() {
    if (this.driver !== 'codex') {
      if (!this.provider?.listModels) return []
      await this.verify(this.instance)
      if (this.agyModels && this.agyModels.until > Date.now()) return this.agyModels.choices
      const choices = await this.provider.listModels(this.command.bind(this))
      await this.verify(this.instance)
      if (this.driver === 'antigravity' && choices.length)
        this.agyModels = { choices, until: Date.now() + 120000 }
      return choices
    }
    await this.verify(this.instance)
    const catalog = new SessionModels()
    catalog.loadCodex({}, await this.codexCatalogPage())
    await this.verify(this.instance)
    return catalog.options
  }

  async readUsage(version: string) {
    if (this.driver !== 'codex') {
      if (!this.provider?.usage) return
      const usage = await this.provider.usage(version, this.command.bind(this))
      await this.verify(this.instance)
      return usage
    }
    await this.codex?.verify(this.authStamp)
    const result = await this.rpc.call('account/rateLimits/read', {}, 12000)
    if (result.accountId && result.accountId !== this.accountId) throw new RecheckRequired()
    await this.codex?.verify(this.authStamp)
    return codexUsage(result)
  }

  async checkHealth(info: { instance: string; version: string }) {
    if (await this.discovery.resolve(this.driver) !== this.binary || await this.version() !== info.version) throw new Error()
    await this.verify(info.instance)
  }
  get usable() {
    return !this.closed
  }
  private async account(login = false) {
    let identity = ''
    if (this.driver !== 'codex') {
      const provider = acpProviders[this.driver]
      try {
        identity = await provider.identity(this.command.bind(this), this.rpc, login)
      } catch (error) {
        if (error instanceof LoginRequired) await this.activation?.remember(false)
        throw error
      }
      if (login && identity && !this.closed) await this.activation?.remember(true)
    } else {
      const account = object((await this.rpc.call('account/read', { refreshToken: false })).account)
      identity = str(account.email) || str(account.accountId)
    }
    if (!identity) throw new LoginRequired()
    const email = /^([^@\s])[^@\s]*@([^@\s]+)$/.exec(identity)
    this.accountLabel = email ? email[1] + '***@' + email[2] : undefined
    const profile = this.provider?.profile?.() ?? this.accountScope
    const legacy = this.discovery.cache.instance(this.driver, this.binary, identity, profile)
    const profiles = this.discovery.profiles
    const knownLegacy = Object.values(this.discovery.cache.read(this.driver).aliases)
    if (this.driver === 'antigravity' || this.driver === 'dsh') {
      const instance = acpInstance(this.driver, legacy,
        this.driver === 'antigravity' ? profiles.agy : profiles.sessions)
      if (!this.instance && !this.closed) {
        await profiles.migrate(this.driver, legacy, instance)
        if (this.driver === 'dsh')
          await profiles.reconcileLocalProfile('dsh', { identity, profile, binary: this.binary, instance, knownLegacy })
      }
      return instance
    }
    if (this.driver === 'minimax' && !this.instance && !this.closed)
      await profiles.reconcileLocalProfile('minimax', { identity, profile, binary: this.binary, instance: legacy, knownLegacy })
    return legacy
  }
  async verify(instance: string) {
    if (this.activation && !(await this.activation.ready())) throw new NotActivated()
    if (!this.acp && this.codex) await this.codex.verify(this.authStamp)
    if (this.closed || this.instance !== instance) throw new Error()
    if (await this.account() !== instance) throw new RecheckRequired()
  }
  private async launchEnv() {
    if (this.provider?.bundledEnv) return this.provider.bundledEnv()
    if (nodeEntry(this.driver, this.binary)) return { ELECTRON_RUN_AS_NODE: '1' }
  }
  private async command(args: string[], timeout = 10000, maxBuffer = 65536) {
    const bundled = await this.launchEnv()
    const profile = this.driver === 'antigravity' ? await this.discovery.profiles.environment() : undefined
    const run = (argv: string[]) => promisify(execFile)(bundled ? process.execPath : this.binary, bundled ? [this.binary, ...argv] : argv, {
      env: { ...cliEnv(), ...bundled, ...profile,
        ...(this.driver === 'dsh' && { GUGU_DSH_SESSIONS: this.discovery.profiles.sessions }) },
      cwd: homedir(),
      timeout,
      maxBuffer,
      windowsHide: true,
    })
    return this.driver === 'dsh' && args[0] === '--profile' ? this.discovery.profiles.withStorage(args, run) : run(args)
  }
  private async version() {
    const version = (await this.command(['--version'])).stdout.match(/\d+\.\d+\.\d+(?:-[\w.-]+)?/)?.[0]
    if (!version) throw new Unsupported()
    return version
  }
  private stage: ExternalProbeStage = 'discovery'
  get probeStage(): ExternalProbeStage {
    if (this.stage === 'handshake' && this.rpc?.failure === 'process_exited' && !this.rpc.receivedFrame)
      return 'startup'
    return this.stage
  }

  get probeTransportFailure() { return this.rpc?.failure }

  /** 动态更新或清空当前回合的 MCP 访问权限，便于已绑定会话跨回合保活时不保留旧授权。 */
  setAccess(access?: McpAccess) {
    this.access = access
  }
  private createAccessProxy(): McpAccess {
    const initial = this.access
    return {
      tools: initial?.tools ?? [],
      resources: initial?.resources,
      instructions: initial?.instructions,
      project: (name, value) => this.access
        ? this.access.project(name, value)
        : { text: '未授权', isError: true },
      readResource: async (uri) => {
        if (!this.access?.readResource) return undefined
        return this.access.readResource(uri)
      },
      call: async (name, args, id, signal) => {
        if (!this.access) throw new Error('工具调用失败或未授权')
        return this.access.call(name, args, id, signal)
      },
    }
  }
  async probe(login = false, workspace?: string, managing = false) {
    this.stage = 'discovery'
    const bin = (this.binary = await this.discovery.resolve(this.driver))
    const provider = this.provider
    // 不允许通过历史读取、预热或后台刷新绕过首次主动授权，包括执行 --version。
    if (nativeProviders[this.driver].activation === 'manual' && !login && !(await this.activation?.ready()))
      throw new NotActivated()
    this.stage = 'version'
    const version = await this.version()
    if (this.closed) throw new Error()
    if (this.driver === 'antigravity') {
      this.stage = 'login'
      try { await authorizeAgy(this.command.bind(this), login) }
      catch (error) {
        if (error instanceof LoginRequired) await this.activation?.remember(false)
        throw error
      }
    }
    if (this.closed) throw new Error()
    this.stage = 'login'
    const launch = this.acp ? undefined : await this.codex?.prepare(bin)
    this.stage = 'startup'
    if (this.closed || (!this.acp && !launch)) throw new Error()
    if (this.access) {
      this.bridge = await openMcp(this.createAccessProxy())
      if (this.closed) {
        this.bridge.close()
        throw new Error()
      }
    }
    const env = await this.launchEnv()
    if (managing && env && provider?.conversationGateway) {
      this.gateway = provider.conversationGateway()
      Object.assign(env, this.gateway.env)
    }
    if (this.closed) throw new Error()
    this.processWorkspace = this.provider?.workspaceProcess ? workspace : undefined
    const profileEnv = this.driver === 'antigravity' ? await this.discovery.profiles.environment() : undefined
    const start = async (args?: string[]) => {
      if (this.closed) throw new Error()
      this.rpc = new Rpc(
        bin,
        this.acp,
        (f) => this.receive(f),
        () => {
          const unexpected = !this.closed
          this.closed = true
          this.finish('unknown')
          if (unexpected) this.onDisconnect?.()
        },
        this.processWorkspace ?? homedir(),
        args,
        this.bridge,
        launch?.home,
        env,
        this.gateway?.banner,
        profileEnv,
      )
      this.stage = 'handshake'
      if (provider) {
        this.protocol = new AcpClient(this.rpc, this.models)
        await this.protocol.initialize(provider.requireReplay)
      }
    }
    if (provider) {
      const args = provider.args(this.mode)
      if (this.driver === 'dsh') await this.discovery.profiles.withStorage(args, start)
      else await start(args)
    } else {
      await start()
      if (!launch) throw new Error()
      await initializeCodex(this.rpc)
      this.stage = 'login'
      this.accountScope = launch.scope
      this.authStamp = launch.stamp
      this.accountId = launch.login.chatgptAccountId
      await this.rpc.call('account/login/start', { type: 'chatgptAuthTokens', ...launch.login })
    }
    this.stage = 'login'
    this.instance = await this.account(login)
    if (launch) {
      if (this.instance !== launch.instance) throw new LoginRequired()
      await this.codex!.verify(launch.stamp)
    }
    if (this.closed) throw new Error()
    this.discovery.connected(this.driver, bin)
    return { instance: this.instance, version }
  }
  private ref(): ExternalSessionRef {
    return { runnerId: 'local', driverInstanceId: this.instance, nativeSessionId: this.native }
  }
  private check(ref: ExternalSessionRef) {
    if (
      !this.instance ||
      this.instance !== ref.driverInstanceId ||
      ref.runnerId !== 'local' ||
      !ref.nativeSessionId
    )
      throw new Error()
  }
  private async open(workspace: string, id?: string) {
    if (!this.instance || this.native) throw new Error()
    // WorkBuddy 按进程目录分库存储，同一 ID 在其他目录也可能成功加载一份空历史。
    if (this.provider?.workspaceProcess && this.processWorkspace !== workspace) throw new Error()
    if (this.acp) {
      const permission = this.provider?.permission
      const isConfigPermission = permission !== undefined && typeof permission === 'object' && 'configId' in permission && 'values' in permission
      this.native = await this.protocol!.open(
        workspace,
        id,
        this.bridge,
        typeof permission === 'object' && !isConfigPermission ? permission[this.mode] : undefined,
        isConfigPermission ? { configId: permission.configId, value: permission.values[this.mode] } : undefined,
      )
    } else {
      const data = await this.rpc.call(id ? 'thread/resume' : 'thread/start', {
        cwd: workspace,
        threadId: id,
        ...codexPolicy(this.mode),
        // 部分 Codex 版本只在计划模式提供原生提问。普通会话仅补充非敏感单题表单。
        dynamicTools: id
          ? undefined
          : [
              {
                type: 'function',
                name: 'ask_user',
                description: '优先使用 request_user_input_async（也支持自由文本）。仅当它不可用时使用本工具。执行仍在运行时继续等待原调用，勿重复提问或提前结束本轮。仅限非敏感问题。单选必须传 options（至少两个不同的非空字符串），不要把选项写入题干。仅自由文本题省略 options。禁止询问密码或凭据。',
                inputSchema: {
                  type: 'object',
                  properties: {
                    question: { type: 'string', minLength: 1 },
                    options: { type: 'array', minItems: 2, items: { type: 'string', minLength: 1 }, uniqueItems: true },
                  },
                  required: ['question'],
                  additionalProperties: false,
                },
              },
            ],
      })
      const policy = codexPolicy(this.mode)
      if (
        data.approvalsReviewer !== policy.approvalsReviewer ||
        data.approvalPolicy !== policy.approvalPolicy ||
        object(data.sandbox).type !== (this.mode === 'full' ? 'dangerFullAccess' : 'workspaceWrite')
      )
        throw new Unsupported()
      const thread = object(data.thread)
      if (!await sameCodexDirectory(str(thread.cwd), workspace)) throw new Error()
      this.native = str(thread.id)
      await this.models.load(this.rpc, false, data)
      this.replayCodex(thread)
    }
    if (!this.native || (id && this.native !== id)) throw new Error()
  }
  private catalogPage?: Promise<Frame>
  private catalogPageCache?: { value: Frame; expiresAt: number }
  private static readonly CATALOG_CACHE_TTL_MS = 5 * 60 * 1000
  private codexCatalogPage() {
    if (this.catalogPageCache && Date.now() < this.catalogPageCache.expiresAt) {
      return Promise.resolve(this.catalogPageCache.value)
    }
    return this.catalogPage ??= this.rpc.call('model/list', { includeHidden: false })
      .then(page => {
        this.catalogPageCache = { value: page, expiresAt: Date.now() + NativeDriverClient.CATALOG_CACHE_TTL_MS }
        return page
      })
      .finally(() => { this.catalogPage = undefined })
  }
  // 常规历史查询不加载写入会话。
  async readCodexHistory(ref: ExternalSessionRef, workspace: string) {
    this.check(ref)
    if (this.acp || this.native) throw new Error()
    // 合并同一连接上的模型目录请求并复用短 TTL 缓存；保留读后 verify 校验账号未切换。
    const [result, page] = await Promise.all([
      this.rpc.call('thread/read', { threadId: ref.nativeSessionId, includeTurns: true }),
      this.codexCatalogPage(),
    ])
    const thread = object(result.thread)
    if (thread.id !== ref.nativeSessionId || !str(thread.cwd) ||
        !await sameCodexDirectory(str(thread.cwd), workspace) || !Array.isArray(thread.turns)) throw new Error()
    // 管理连接可并发读取不同线程，模型选择和消息投影只属于当前请求。
    const models = new SessionModels()
    models.loadCodex(thread, page)
    await this.verify(ref.driverInstanceId)
    const items: AgentMessage[] = []
    this.replayCodex(thread, items)
    return { items, models, idle: idleCodexThread(thread) }
  }
  private replayCodex(thread: Frame, items = this.replay) {
    for (const turn of rows(thread.turns)) {
      const tools = new Map<string, AgentMessage>()
      for (const item of rows(turn.items)) {
        if (item.type === 'userMessage') {
          const content = rows(item.content).map(nativeContent)
          if (content.length) items.push({ id: randomUUID(), role: 'user', content, createdAt: historyMessageTime(item, turn) })
        }
        const questionRecord = dynamicAnswer(item)
        if (questionRecord) {
          items.push({ id: randomUUID(), role: 'user', createdAt: historyMessageTime(item, turn), content: [], questionRecord })
          continue
        }
        const group = asyncQuestion(item)
        if (item.type === 'agentMessage' && (str(item.text) || group))
          items.push({ id: randomUUID(), role: 'assistant', createdAt: historyMessageTime(item, turn),
            ...(group && { asyncQuestion: group }),
            content: [{ type: 'text', text: str(item.text) }] })
        if (item.type === 'contextCompaction')
          items.push({ id: str(item.id) || randomUUID(), role: 'context_compacted', content: [], createdAt: historyMessageTime(item, turn) })
        this.replayTool('item/completed', { item }, items, tools)
      }
    }
  }
  async create(workspace: string, _initialInput?: readonly AgentContent[], title?: string) {
    await this.open(workspace)
    // Codex 首轮之前默认只在内存中保留空线程，命名后才能跨进程恢复。
    if (!this.acp)
      await this.rpc.call('thread/name/set', {
        threadId: this.native,
        name: title || '咕咕 · ' + workspace.split(/[\\/]/).pop(),
      })
    else if (title && this.protocol?.canSetTitle)
      title = await this.protocol.setTitle(this.native, title)
    return { session: { ref: this.ref() }, ...(title && { title }) }
  }
  async catalog(ids: ReadonlySet<string>) {
    if (this.closed || !this.instance) throw new Error()
    if (this.acp) {
      if (!this.provider?.conversations) throw new Unsupported()
      return this.provider.conversations.list(ids, this.command.bind(this))
    }
    return codexCatalog(ids, (archived, cursor) =>
      this.rpc.call('thread/list', { archived, cursor, limit: 100, sourceKinds: [] }))
  }
  async inspectSession(ref: ExternalSessionRef, onUnloaded?: () => Promise<Presence>): Promise<Presence> {
    this.check(ref)
    const id = ref.nativeSessionId
    if (!nativeProviders[this.driver].nativeDelete || !validNativeId(id) || this.closed) return 'unknown'
    if (this.acp) return this.provider?.conversations?.inspect(id, this.command.bind(this)) ?? 'unknown'
    try {
      const { thread } = await this.rpc.call('thread/read', { threadId: id, includeTurns: false })
      return object(thread).id === id ? 'exists' : 'unknown'
    } catch (error) {
      if (error instanceof MissingHistory) return 'missing'
      if (!(error instanceof UnloadedThread)) throw error
      if (onUnloaded) return onUnloaded()
      // 仅在独立的核对连接上恢复；不能把未加载当作不存在。
      try {
        const { thread } = await this.rpc.call('thread/resume', { threadId: id })
        return object(thread).id === id ? 'exists' : 'unknown'
      } catch (resumeError) {
        if (resumeError instanceof MissingHistory) return 'missing'
        throw resumeError
      }
    }
  }
  static nativeRename(driver: NativeDriver) {
    return driver === 'codex' || !!acpProviders[driver].renameSession || !!acpProviders[driver].conversationGateway
  }
  get canRename() {
    return !!this.protocol?.canSetTitle || NativeDriverClient.nativeRename(this.driver)
  }
  async renameSession(ref: ExternalSessionRef, workspace: string, title: string, validate: () => void) {
    this.check(ref)
    const id = ref.nativeSessionId
    const check = async () => {
      await this.verify(ref.driverInstanceId)
      validate()
    }
    if (this.closed || this.native || !title.trim() || title.length > 200) throw new Error()
    if (this.protocol?.canSetTitle) {
      await check()
      return this.protocol.setTitle(id, title)
    }
    if (!validNativeId(id)) throw new Error()
    if (!this.acp) {
      const { thread } = await this.rpc.call('thread/read', { threadId: id, includeTurns: false })
      if (object(thread).id !== id || !str(object(thread).cwd) ||
          !await sameCodexDirectory(str(object(thread).cwd), workspace)) throw new Error()
      await check()
      await this.rpc.call('thread/name/set', { threadId: id, name: title })
      return title
    }
    if (this.gateway && workspace === this.processWorkspace) {
      await this.gateway.rename(id, workspace, title, check)
      return title
    }
    if (!this.provider?.renameSession) throw new Unsupported()
    await check()
    return this.provider.renameSession(id, workspace, title, this.command.bind(this))
  }
  async deleteSession(ref: ExternalSessionRef, validate: () => void, missingOnly = false, workspace?: string) {
    this.check(ref)
    const id = ref.nativeSessionId
    // 禁止空参数、部分 ID 和选项注入，清理命令只允许命中一个完整 ID。
    if (this.closed || this.native || (!this.protocol?.canDelete && !validNativeId(id)))
      throw new Error()
    validate()
    if (!missingOnly && this.protocol?.canDelete) return this.protocol.remove(id)
    if (this.gateway && workspace && workspace === this.processWorkspace)
      return this.gateway.remove(id, workspace, missingOnly, async () => {
        await this.verify(ref.driverInstanceId)
        validate()
      })
    if (!missingOnly && this.provider?.removeSession && workspace)
      return this.provider.removeSession(id, workspace, this.command.bind(this))
    if (!this.acp && !missingOnly) {
      await this.rpc.call('thread/delete', { threadId: id })
      return
    }
    const presence = await this.inspectSession(ref)
    if (presence === 'missing') return
    if (presence !== 'exists') throw new Error()
    if (missingOnly) throw new WriterBusy()
    if (this.closed) throw new Error()
    validate()
    if (!this.provider?.conversations) throw new Unsupported()
    await this.provider.conversations.remove(id, this.command.bind(this))
  }
  async resume(ref: ExternalSessionRef, workspace?: string) {
    this.check(ref)
    if (!workspace) throw new Error()
    if (this.native) throw new Error()
    this.loading = ref.nativeSessionId
    try {
      await this.open(workspace, ref.nativeSessionId)
      this.historyWorkspace = workspace
    } catch (error) {
      if (this.provider?.conversations && error instanceof Rejected && validNativeId(ref.nativeSessionId) &&
          await this.provider.conversations.inspect(ref.nativeSessionId, this.command.bind(this)) === 'missing')
        throw new MissingHistory()
      throw error
    } finally {
      this.loading = ''
      this.replayQuestion = undefined
    }
  }
  private processWorkspace?: string
  private historyWorkspace?: string
  private loading = ''
  private commandSession = ''
  private commands: { name: string; description: string; hint?: string }[] = []
  onCommands?: () => void

  get availableCommands() {
    return this.native && this.commandSession === this.native ? this.commands : undefined
  }
  private replayTool(method: string, p: Frame, items = this.replay, tools = this.replayTools) {
    const event = toolUpdate(method, p, this.driver)
    if (!event) return
    // 工具更新可能与正文交错，按 ID 更新首次出现的卡片，避免每次回扫整段历史。
    const old = tools.get(event.toolId)
    if (old) old.tools = [mergeTool(event, old.tools?.[0])]
    else {
      const message: AgentMessage = { id: randomUUID(), role: 'tool', content: [], tools: [mergeTool(event)] }
      tools.set(event.toolId, message)
      items.push(message)
    }
  }
  async restoreHistory(ref: ExternalSessionRef, workspace: string) {
    // DSH 的只读插件独立校验会话与目录。两端都成功后才能展示，恢复失败不采用查询结果。
    if (this.provider?.history && this.protocol && !this.protocol.replay) {
      this.check(ref)
      if (this.native || !workspace) throw new Error()
      const [, items] = await Promise.all([
        this.resume(ref, workspace),
        this.provider.history(ref.nativeSessionId, workspace, this.command.bind(this)),
      ])
      return { items: this.projectNativeHistory(items) }
    }
    await this.resume(ref, workspace)
    return this.readMessages(ref)
  }
  private projectNativeHistory(items: AgentMessage[]) {
    return this.driver === 'dsh'
      ? items.map(item => item.tools ? { ...item, tools: item.tools.map(dshHistoryTool) } : item)
      : items
  }
  private resumedIdle = false
  async readMessages(ref: ExternalSessionRef) {
    this.check(ref)
    if (ref.nativeSessionId !== this.native) throw new Error()
    if (this.provider?.history && !this.protocol?.replay && this.historyWorkspace)
      return { items: this.projectNativeHistory(await this.provider.history(ref.nativeSessionId, this.historyWorkspace, this.command.bind(this))) }
    return { items: this.replay, idle: this.resumedIdle }
  }
  async reconcile(ref: ExternalSessionRef, run: string) {
    this.check(ref)
    if (!run || this.acp) return 'unknown' as const
    const thread = object(
      (await this.rpc.call('thread/read', { threadId: ref.nativeSessionId, includeTurns: true })).thread,
    )
    if (thread.id !== ref.nativeSessionId) return 'unknown' as const
    if (this.native === ref.nativeSessionId) this.resumedIdle = idleCodexThread(thread)
    return status(rows(thread.turns).find((t) => t.id === run)?.status)
  }
  private codexInput(blocks: readonly AgentContent[]) {
    return blocks.map(c => {
      if (c.type === 'text') return { ...c, text_elements: [] }
      if (c.type === 'image') return { type: 'image', url: 'data:' + c.mimeType + ';base64,' + c.data }
      throw new Rejected()
    })
  }
  async steer(ref: ExternalSessionRef, expectedTurnId: string, input: readonly AgentContent[]) {
    this.check(ref)
    if (this.acp || this.closed || !this.live || this.live.finished || this.run !== expectedTurnId ||
        !expectedTurnId || ref.nativeSessionId !== this.native) throw new Rejected()
    const result = await this.rpc.call('turn/steer', {
      threadId: this.native, expectedTurnId, input: this.codexInput(input),
    })
    if (result.turnId !== expectedTurnId) throw new Error()
  }
  async send(ref: ExternalSessionRef, input: readonly AgentContent[], effort?: string) {
    if (effort !== undefined && !this.models.selected?.efforts?.includes(effort)) throw new Error()
    const text = input[0]?.type === 'text' ? input[0].text : ''
    const files = input.slice(text ? 1 : 0).map((c) => {
      if (c.type !== 'image' && c.type !== 'audio') throw new Error()
      return c
    })
    const blocks = promptInput(text, files, this.models.selected)
    this.check(ref)
    if (this.closed || (this.live && !this.live.finished) || this.native !== ref.nativeSessionId)
      throw new Error()
    this.run = ''
    this.started = false
    this.message = ''
    this.early = []
    this.toolScopes.clear()
    this.observedTools.clear()
    this.suggestedTitle = ''
    const stream = (this.live = new Stream())
    this.watchdog = setTimeout(() => this.close(), 3600000)
    if (this.acp) {
      this.run = this.rpc.pid ? acpReceipt(this.rpc.pid, this.native, text) : randomUUID()
      this.prompt(blocks)
    } else {
      const result = await this.rpc.call('turn/start', {
        threadId: this.native,
        model: this.models.current || undefined,
        effort,
        input: this.codexInput(blocks),
      })
      this.run = str(object(result.turn).id)
      if (!this.run) throw new Error()
      for (const frame of this.early.splice(0)) this.receive(frame)
    }
    return { nativeRunId: this.run, events: stream.read() }
  }
  private prompt(input: readonly AgentContent[]) {
    const start = Date.now(), live = this.live, pid = this.rpc?.pid, session = this.native
    void this.protocol!.prompt(session, input).then(
      (result) => {
        const reason = str(result.stopReason)
        const next = this.nextQuestion
        this.nextQuestion = undefined
        if (reason === 'end_turn' && next && !this.pending) {
          this.wait(next.request, undefined)
          return
        }
        if (['max_tokens', 'max_turn_requests', 'refusal'].includes(reason)) this.finish('failed', reason)
        else this.finish(status(reason))
      },
      async (err) => {
        if (this.live !== live || this.closed) return
        if (!(err instanceof Rejected)) return this.finish('unknown')
        let failure = err.failure
        const provider = this.provider
        if (failure.code === 'internal_error' && pid && provider?.diagnoseFailure && provider.profile) {
          failure = await provider.diagnoseFailure(provider.profile(), pid, session, start, Date.now()) ?? failure
        }
        if (this.live === live && !this.closed) this.finish('failed', 'failed', failure)
      },
    )
  }
  async cancel(ref: ExternalSessionRef) {
    this.check(ref)
    if (ref.nativeSessionId !== this.native || !this.run) throw new Error()
    if (this.pending) this.respond(this.pending.request.prompt.requestId, {}, true)
    if (this.live?.finished) return
    clearTimeout(this.watchdog)
    this.watchdog = setTimeout(() => this.close(), 20000)
    if (this.acp) this.protocol!.cancel(this.native)
    else {
      // 受理回执可能早于 turn/started，避免中断一个尚未登记的轮次。
      for (let i = 0; i < 40 && !this.started && !this.live?.finished; i++)
        await new Promise((resolve) => setTimeout(resolve, 25))
      if (!this.live?.finished)
        await this.rpc.call('turn/interrupt', { threadId: this.native, turnId: this.run })
    }
  }
  respond(requestId: string, payload: Answer, expired = false) {
    const entry = this.pending
    if (!entry || requestId !== entry.request.prompt.requestId) throw new Error()
    const result = entry.request.reply(payload, expired)
    if (entry.id === undefined) {
      this.clear()
      // 已结束的原生轮次没有 JSON-RPC 请求 ID，用户提交后才向同一会话发送回答。
      this.live?.push({ type: 'interaction.closed', requestId, expired })
      if (expired) return this.finish('cancelled')
      this.message = ''
      this.prompt([{ type: 'text', text: str(result.text) }])
      return
    }
    if (!expired && entry.request.resolve) {
      const resolved = entry.request.resolve(payload, this.rpc)
      const stream = this.live
      this.clear()
      return resolved.then(() => {
        if (this.closed || stream !== this.live) throw new Error()
        this.rpc.write({ id: entry.id, result })
        stream?.push({ type: 'interaction.closed', requestId })
      })
    }
    if (entry.callId && !expired) {
      const answer = str(rows(result.contentItems)[0]?.text)
      if (answer) this.answerCalls.set(entry.callId, { requestId, answer })
    }
    this.rpc.write({ id: entry.id, result })
    this.clear(expired ? 'expired' : payload.optionId === 'allow' ? 'allowed' : 'denied')
    this.live?.push({ type: 'interaction.closed', requestId, expired })
  }
  private wait(request: NonNullable<ReturnType<typeof interaction>>, id: unknown, callId?: string) {
    const timer = setTimeout(() => {
      try {
        this.respond(request.prompt.requestId, {}, true)
      } catch {
        this.close()
      }
    }, 120000)
    this.pending = { id, request, timer, callId }
    this.live?.push({
      type: request.prompt.kind === 'question' ? 'question.requested' : 'permission.requested',
      interaction: request.prompt,
    })
    return
  }
  private clear(outcome: Decision = 'expired') {
    if (this.pending?.request.prompt.kind === 'permission') this.permissions.native.finish(outcome)
    clearTimeout(this.pending?.timer)
    this.pending = undefined
  }
  private confirmAnswer(item: Frame) {
    const id = str(item.id)
    const pending = this.answerCalls.get(id)
    if (!pending || dynamicAnswer(item)?.items[0]?.answer !== pending.answer) return
    this.answerCalls.delete(id)
    this.live?.push({ type: 'answer.confirmed', requestId: pending.requestId })
  }
  private finish(result: Resolution, code = 'failed', failure?: RunFailure) {
    clearTimeout(this.watchdog)
    this.clear()
    this.answerCalls.clear()
    this.nextQuestion = undefined
    this.live?.push(result === 'failed' ? { type: 'run.failed', code, failure: failure ?? classifyRunFailure(code) } : { type: `run.${result}` })
  }
  close() {
    this.closed = true
    this.answerCalls.clear()
    this.bridge?.close()
    this.rpc?.close()
    this.clear()
    clearTimeout(this.watchdog)
  }
  private async refreshLogin(id: unknown) {
    const launch = await this.codex?.prepare(this.binary, true)
    if (!launch || launch.instance !== this.instance || launch.login.chatgptAccountId !== this.accountId)
      throw new LoginRequired()
    this.authStamp = launch.stamp
    this.rpc.write({ id, result: launch.login })
  }
  private receive(frame: Frame) {
    const method = str(frame.method)
    if (!this.acp && method === 'account/rateLimits/updated') {
      const params = object(frame.params)
      const usage = codexUsage(params)
      if (usage && (!params.accountId || params.accountId === this.accountId)) this.onUsage?.(usage)
      return
    }
    if (!this.acp && method === 'account/chatgptAuthTokens/refresh' && frame.id !== undefined) {
      if (object(frame.params).previousAccountId && object(frame.params).previousAccountId !== this.accountId)
        return this.close()
      void this.refreshLogin(frame.id).catch(() => this.close())
      return
    }
    const p = object(frame.params)
    const update = object(p.update)
    const item = object(p.item)
    const session = this.acp ? p.sessionId : p.threadId
    const run = p.turnId ?? object(p.turn).id
    if (this.acp && method === 'session/update' && !('id' in frame) && update.sessionUpdate === 'available_commands_update') {
      if (typeof session !== 'string' || !session || (this.native && this.native !== session) ||
          (this.loading && this.loading !== session) || !Array.isArray(update.availableCommands)) return
      this.commandSession = session
      const seen = new Set<string>()
      this.commands = update.availableCommands.slice(0, 100).flatMap((raw: unknown) => {
        const entry = object(raw)
        const name = str(entry.name)
        if (!/^[\p{L}\p{N}_.:-]{1,80}$/u.test(name) || seen.has(name)) return []
        seen.add(name)
        return [{ name, description: str(entry.description).slice(0, 300), hint: str(object(entry.input).hint).slice(0, 120) }]
      })
      if (this.native) this.onCommands?.()
      return
    }
    if (this.loading && session === this.loading && method === 'session/update' && !('id' in frame)) {
      const content = object(update.content)
      this.replayQuestion ??= this.provider?.replayQuestions?.()
      const questionRecord = this.replayQuestion?.(update)
      this.replayTool(method, p)
      if (questionRecord && update.sessionUpdate !== 'user_message_chunk') {
        this.replay.push({ id: randomUUID(), role: 'user', content: [], questionRecord, createdAt: historyMessageTime(update) })
      }
      if (update.sessionUpdate === 'user_message_chunk' || update.sessionUpdate === 'agent_message_chunk') {
        const role = update.sessionUpdate === 'user_message_chunk' ? 'user' : 'assistant'
        // WorkBuddy 将同一条用户消息的文件与正文分块回放。只拼接相邻、同 ID 的用户块。
        const nativeId = str(update.messageId)
        const previous = this.replay.at(-1)
        const block = nativeContent(content)
        const createdAt = historyMessageTime(update)
        if (role === 'user' && nativeId && previous?.role === role && previous.nativeId === nativeId) {
          previous.content = [...previous.content, block]
          delete previous.questionRecord
          if (!previous.createdAt) previous.createdAt = createdAt
        } else {
          this.replay.push({ id: randomUUID(), nativeId, role, content: [block], createdAt, ...(questionRecord && { questionRecord }) })
        }
      }
      return
    }
    const stream = this.live
    if (!stream || stream.finished || session !== this.native || (this.run && run && run !== this.run)) {
      if ('id' in frame) this.reject(frame)
      return
    }
    if (!('id' in frame)) {
      const name = this.acp
        ? method === 'session/update' && update.sessionUpdate === 'session_info_update' && str(update.title)
        : method === 'thread/name/updated' && str(p.threadName)
      if (name && name.trim()) this.suggestedTitle = name.trim()
    }
    if (!this.run) {
      if (this.early.length >= 128) throw new Error()
      this.early.push(frame)
      return
    }
    if ('id' in frame) {
      if (typeof frame.id !== 'number' && typeof frame.id !== 'string') throw new Error()
      if (this.seenRequests.has(frame.id)) return
      if (this.seenRequests.size >= 1024) throw new Error()
      this.seenRequests.add(frame.id)
      const toolCall = object(p.toolCall)
      const toolId = str(toolCall.toolCallId)
      if (this.acp && method === 'session/request_permission' && this.observedTools.has(toolId)) {
        const identity = toolIdentity(toolCall, true, this.driver)
        if (identity.toolName) stream.push({ type: 'tool.updated', toolId, title: '', identity, status: 'running' })
      }
      if (this.acp && (method === 'item/tool/call' || method === 'item/tool/requestUserInput')) return this.reject(frame)
      const native = method === 'session/request_permission' ? this.provider?.nativeQuestion?.(p) : undefined
      if (native === null) return this.reject(frame)
      const request = native ?? interaction(method, p, this.toolScopes.get(toolId),
        this.acp ? (raw) => driverPermissionQuestion(this.driver, raw) : undefined)
      if (!request) return this.reject(frame)
      if (request.prompt.kind === 'permission') {
        this.permissions.native.requests++
        if (this.pending) this.permissions.native.finish('denied')
      }
      if (this.pending) return this.reject(frame)
      // DSH 的 ACP 只支持逐次决策，自动模式仍只选当前请求声明的单次许可。
      const delegated = this.bridge && bridgePermission(this.driver, method, p)
      const automatic = this.provider?.permission === 'once' && this.mode === 'full' && method === 'session/request_permission'
      if (request.prompt.kind === 'permission' && (delegated || automatic) && request.prompt.options?.some(o => o.kind === 'allow_once')) {
        this.rpc.write({ id: frame.id, result: request.reply({ optionId: 'allow' }) })
        this.permissions.native.finish('auto_allowed')
        return
      }
      return this.wait(request, frame.id, request.prompt.dynamicQuestion ? str(p.callId) : undefined)
    }
    if (method === 'serverRequest/resolved' && this.pending && p.requestId === this.pending.id) {
      const requestId = this.pending.request.prompt.requestId
      this.clear()
      stream.push({ type: 'interaction.closed', requestId, expired: true })
    }
    if (method === 'item/completed') this.confirmAnswer(item)
    if (method === 'turn/started' && run === this.run) this.started = true
    if (method === 'turn/completed' && run === this.run) {
      // 部分客户端仅在轮次快照中补齐命令结果。
      for (const item of rows(object(p.turn).items)) {
        this.confirmAnswer(item)
        const group = asyncQuestion(item)
        if (group) stream.push({ type: 'message.completed', message: {
          id: group.itemId, role: 'assistant', asyncQuestion: group, content: [{ type: 'text', text: str(item.text) }],
        } })
        const event = toolUpdate('item/completed', { item })
        if (event) stream.push(event)
      }
      const turn = object(p.turn)
      const turnError = classifyRunFailure({error: turn.error, message: turn.errorMessage})
      return this.finish(status(turn.status), 'failed', turnError)
    }
    if (this.acp && method === 'session/update' && !('id' in frame) && update.sessionUpdate === 'compaction_update') {
      const statusText = str(update.status)
      const messageId = str(update.compactionId) || str(update.id) || randomUUID()
      if (statusText === 'in_progress' || statusText === 'started')
        stream.push({ type: 'context.compaction', status: 'started', messageId })
      else if (statusText === 'completed' || !statusText)
        stream.push({ type: 'context.compaction', status: 'completed', messageId })
      return
    }
    if (!this.acp && (method === 'item/started' || method === 'item/completed') && item.type === 'contextCompaction') {
      stream.push({
        type: 'context.compaction',
        status: method === 'item/started' ? 'started' : 'completed',
        messageId: str(item.id) || randomUUID(),
      })
      return
    }
    if (method === 'item/agentMessage/delta' && run === this.run)
      stream.push({ type: 'message.delta', messageId: str(p.itemId), text: str(p.delta) })
    if (method === 'item/completed' && item.type === 'agentMessage')
      stream.push({
        type: 'message.completed',
        message: { id: str(item.id), role: 'assistant', asyncQuestion: asyncQuestion(item), content: [{ type: 'text', text: str(item.text) }] },
      })
    if (method === 'session/update' && update.sessionUpdate === 'agent_message_chunk') {
      this.message ||= randomUUID()
      const block = object(update.content)
      const content = nativeContent(block)
      if (content.type === 'text') {
        if (content.text) stream.push({ type: 'message.delta', messageId: this.message, text: content.text })
      } else {
        stream.push({ type: 'message.completed', message: { id: randomUUID(), role: 'assistant', content: [content] } })
        this.message = ''
      }
    }
    const event = toolUpdate(method, p, this.driver)
    if (event) {
      if (this.acp) {
        this.message = ''
        if (this.observedTools.size < 1024) this.observedTools.add(event.toolId)
        const scope = event.input || event.title
        if (event.status !== 'running') this.toolScopes.delete(event.toolId)
        else if (scope) this.toolScopes.set(event.toolId, scope)
        const request = this.provider?.pendingQuestion?.(update)
        if (request) this.nextQuestion = { toolId: event.toolId, request }
        else if (this.nextQuestion?.toolId === event.toolId) this.nextQuestion = undefined
      }
      stream.push(event)
    }
  }
  private reject(f: Frame) {
    this.rpc.write({ id: f.id, error: { code: -32601, message: '不支持此请求' } })
  }
}
