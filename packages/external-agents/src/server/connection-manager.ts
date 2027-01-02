import { RecheckRequired } from './codex-home.js'
import { Rejected } from './rpc.js'
import { UsageCache } from './usage-cache.js'
import { nativeProviders } from '../shared/ui.js'
import type { ExternalAgentConnection, ExternalProbeFailure, HarnessUsage, NativeDriver } from '../shared/ui.js'
import { NativeDriverClient, LoginRequired, Missing, NotActivated, Unsupported } from './drivers/native.js'

function codexAccountProbeFailed(status: ExternalAgentConnection | undefined) {
  return status?.driverId === 'codex' && status.state === 'error' && status.failureStage === 'login'
}

type Snapshot = { status: ExternalAgentConnection; instance?: string; client?: NativeDriverClient }

export function connectionStatus(id: NativeDriver): ExternalAgentConnection {
  const provider = nativeProviders[id]
  return {
    driverId: id,
    displayName: provider.name,
    cliCommand: provider.command,
    state: 'available',
    installHint: provider.install,
    capabilities: {
      discover: false,
      readHistory: true,
      resume: true,
      cancel: true,
      permission: true,
      question: id === 'codex' || id === 'antigravity' || id === 'minimax' || id === 'workbuddy',
      modelSelect: true,
      image: false,
      audio: false,
      embeddedContext: false,
    },
  }
}

// 每个工作区、每种驱动一条管理连接。只做探测、额度、枚举及 Codex 只读历史查询，不创建或恢复线程。
export class ConnectionManager {
  private current?: Snapshot
  private pending?: Promise<Snapshot>
  private authorizing = false
  private opening?: NativeDriverClient
  private timer?: NodeJS.Timeout
  private cancelRetry?: () => void
  private failures = 0
  private closed = false

  constructor(private id: NativeDriver, private update: (snapshot: Snapshot, notify: boolean) => void,
    private codex?: import('./codex-home.js').CodexHome,
    private discovery?: import('./discovery/index.js').Discovery,
    private usageChanged: () => void = () => {},
    private suspend: () => void = () => {},
    private reportFailure?: (failure: ExternalProbeFailure) => void) {}

  private cache?: UsageCache

  usage(force = false) {
    return this.cache?.read(force)
  }

  get usageState() {
    return this.cache?.snapshot()
  }

  publishUsage(instance: string, usage: HarnessUsage) {
    if (!this.cache || this.current?.instance !== instance) return false
    this.cache.publish(usage)
    return true
  }

  private clearUsage() {
    this.cache?.close()
    this.cache = undefined
  }

  get busy() { return !!this.pending }

  get snapshot() {
    return this.current
  }

  close() {
    this.closed = true
    this.cancelRetry?.()
    clearTimeout(this.timer)
    this.opening?.close()
    this.current?.client?.close()
    this.clearUsage()
    this.current = undefined
  }

  get(force = false, background = false, login = false): Promise<Snapshot> {
    if (this.closed) return Promise.reject(new Error())
    if (this.pending) {
      if (!login || this.authorizing) return this.pending
      return this.pending.then(snapshot => snapshot.client ? snapshot : this.get(true, false, true))
    }
    if (this.current && !force) return Promise.resolve(this.current)
    clearTimeout(this.timer)
    const previous = this.current
    this.current = undefined
    if (previous?.client) {
      this.suspend()
      previous.client.close()
    }
    this.clearUsage()
    if (!background) this.failures = 0
    this.authorizing = login
    const initialProbe = !force && !background && !login
    this.pending = this.connect(force, login, background && (!!previous?.client || codexAccountProbeFailed(previous?.status))).then(snapshot => {
      const { state, failureStage } = snapshot.status
      const startupFailed = (state === 'error' || state === 'incompatible')
        && (failureStage === 'version' || failureStage === 'startup' || failureStage === 'handshake')
      if (initialProbe && this.current === snapshot && codexAccountProbeFailed(snapshot.status)) {
        this.schedule(1000, () => { void this.get(true, true).catch(() => {}) })
        return snapshot
      }
      // 初次探测只安排一次补测。主动重新检测或断开连接会取消这次定时任务。
      if (initialProbe && this.current === snapshot && (state === 'not_installed' || startupFailed)) {
        this.schedule(10000, () => { void this.get(true, true).catch(() => {}) })
      }
      return snapshot
    }).finally(() => {
      this.pending = undefined
      this.authorizing = false
    })
    return this.pending
  }

  private schedule(ms: number, task: () => void) {
    clearTimeout(this.timer)
    this.timer = setTimeout(task, ms)
    this.timer.unref()
  }

  private failed(status: ExternalAgentConnection, notify: boolean) {
    const snapshot = { status }
    this.clearUsage()
    this.current = snapshot
    this.update(snapshot, notify)
    return snapshot
  }

  private async connect(notify: boolean, login: boolean, recovering: boolean, lastFailure?: ExternalAgentConnection): Promise<Snapshot> {
    // 恢复期间共用同一个 pending。界面保留原状态，实际操作不能复用旧客户端。
    if (recovering) {
      const wait = [0, 1000, 3000, 10000][this.failures++]
      if (wait === undefined) return this.failed(lastFailure ?? { ...connectionStatus(this.id), state: 'error' }, notify)
      if (wait) await new Promise<void>(resolve => {
        this.cancelRetry = resolve
        this.schedule(wait, resolve)
      })
      this.cancelRetry = undefined
    }
    if (this.closed) throw new Error()
    const id = this.id
    const client = new NativeDriverClient(id, undefined, undefined, this.codex, this.discovery)
    this.opening = client
    const provider = nativeProviders[id]
    const result = connectionStatus(id)
    let info
    const startedAt = performance.now()
    try {
      info = await client.probe(login)
      if (!client.usable) throw new Error()
    } catch (error) {
      client.close()
      if (this.closed) throw error
      result.state = error instanceof NotActivated ? 'installed' : error instanceof LoginRequired ? 'needs_login'
        : error instanceof Unsupported ? 'incompatible' : error instanceof Missing ? 'not_installed' : 'error'
      if (result.state === 'error' || result.state === 'incompatible' || (login && result.state === 'needs_login')) {
        result.failureStage = client.probeStage
        const reason = client.probeTransportFailure ?? (error instanceof Unsupported ? 'incompatible'
          : error instanceof LoginRequired ? 'authorization_required' : error instanceof Rejected ? 'rejected' : 'failed')
        this.reportFailure?.({ driver: id, stage: result.failureStage, reason, interactive: login,
          elapsedMs: Math.round(performance.now() - startedAt) })
      }
      if (result.state === 'error' && recovering) {
        return this.connect(notify, false, true, result)
      }
      return this.failed(result, notify)
    } finally {
      if (this.opening === client) this.opening = undefined
    }
    if (this.closed) throw new Error()
    result.accountLabel = client.accountLabel
    result.version = info.version
    result.capabilities.readHistory = client.readHistory
    result.capabilities.nativeDelete = client.canDelete
    result.capabilities.audio = client.models.audio
    result.capabilities.image = client.models.image
    const snapshot = { status: result, client, instance: info.instance }
    this.current = snapshot
    const connectedAt = Date.now()
    const lost = (error?: unknown) => {
      if (this.closed || this.current !== snapshot) return
      // 短时间反复崩溃才累积退避，正常运行后的配置刷新应立即重验。
      if (Date.now() - connectedAt >= 30000) this.failures = 0
      if (error instanceof LoginRequired || error instanceof NotActivated) {
        client.close()
        this.failed({ ...connectionStatus(id), state: error instanceof LoginRequired ? 'needs_login' : 'installed' }, true)
        return
      }
      void this.get(true, true).catch(() => {})
    }
    if (provider.usageInterval) {
      this.cache = new UsageCache(provider.usageInterval, async () => {
        try {
          return await client.readUsage(info.version)
        } catch (error) {
          if (error instanceof LoginRequired || error instanceof RecheckRequired || error instanceof NotActivated) lost(error)
          throw error
        }
      }, this.usageChanged)
      client.onUsage = value => {
        if (this.current === snapshot) this.publishUsage(info.instance, value)
      }
    }
    client.onDisconnect = lost
    const check = async () => {
      try {
        await client.checkHealth(info)
        if (this.current === snapshot) {
          this.failures = 0
          this.schedule(120000, check)
        }
      } catch (error) { lost(error) }
    }
    this.schedule(120000, check)
    this.update(snapshot, notify)
    return snapshot
  }
}
