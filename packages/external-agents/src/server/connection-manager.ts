import { nativeProviders } from '../shared/ui.js'
import type { ExternalAgentConnection, HarnessUsage, NativeDriver } from '../shared/ui.js'
import { NativeDriverClient, LoginRequired, Missing, NotActivated, Unsupported } from './drivers/native.js'

type Snapshot = { status: ExternalAgentConnection; instance?: string; client?: NativeDriverClient }

// 每个工作区、每种驱动一条管理连接。只做探测、额度、枚举及 Codex 只读历史查询，不创建或恢复线程。
export class ConnectionManager {
  private current?: Snapshot
  private pending?: Promise<Snapshot>
  private authorizing = false
  private opening?: NativeDriverClient
  private timer?: NodeJS.Timeout
  private failures = 0
  private closed = false

  constructor(private id: NativeDriver, private update: (snapshot: Snapshot, notify: boolean) => void,
    private codex?: import('./codex-home.js').CodexHome,
    private discovery?: import('./discovery/index.js').Discovery) {}

  private cached?: { snapshot: Snapshot; until: number; value: Promise<HarnessUsage | undefined> }

  // 缓存绑定到连接实例。重连和切换账号后，迟到的旧请求不得覆盖新的额度。
  async usage() {
    const snapshot = this.current
    if (!snapshot?.client || !snapshot.status.version) return
    if (this.cached?.snapshot !== snapshot || this.cached.until <= Date.now()) {
      this.cached = { snapshot, until: Date.now() + 120000,
        value: snapshot.client.readUsage(snapshot.status.version).catch(() => undefined) }
    }
    const request = this.cached.value
    const value = await request
    if (this.current !== snapshot || this.cached?.snapshot !== snapshot) return
    if (this.cached.value !== request) return this.cached.value
    // 空响应不占用成功结果的缓存周期，允许立即重试。
    if (!value) this.cached = undefined
    return value
  }

  publishUsage(instance: string, usage: HarnessUsage) {
    const snapshot = this.current
    if (snapshot?.instance !== instance) return false
    this.cached = { snapshot, until: Date.now() + 120000, value: Promise.resolve(usage) }
    return true
  }

  get snapshot() {
    return this.current
  }

  close() {
    this.closed = true
    clearTimeout(this.timer)
    this.opening?.close()
    this.current?.client?.close()
    this.cached = undefined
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
    this.current?.client?.close()
    this.cached = undefined
    this.current = undefined
    if (!background) this.failures = 0
    this.authorizing = login
    this.pending = this.connect(force, login).finally(() => {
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
    this.cached = undefined
    this.current = snapshot
    this.update(snapshot, notify)
    if (nativeProviders[this.id].activation === 'manual' && status.state !== 'not_installed') return snapshot
    const delay = [1000, 3000, 10000][this.failures++]
    this.schedule(status.state === 'error' && delay ? delay : 180000, () => {
      void this.get(true, true).catch(() => {})
    })
    return snapshot
  }

  private async connect(notify: boolean, login: boolean): Promise<Snapshot> {
    const id = this.id
    const client = new NativeDriverClient(id, undefined, undefined, this.codex, this.discovery)
    this.opening = client
    const provider = nativeProviders[id]
    const result: ExternalAgentConnection = {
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
        question: id === 'codex' || id === 'antigravity',
        modelSelect: true,
        image: false,
        audio: false,
        embeddedContext: false,
      },
    }
    let info
    try {
      info = await client.probe(login)
      if (!client.usable) throw new Error()
    } catch (error) {
      client.close()
      if (this.closed) throw error
      result.state = error instanceof NotActivated ? 'installed' : error instanceof LoginRequired ? 'needs_login'
        : error instanceof Unsupported ? 'incompatible' : error instanceof Missing ? 'not_installed' : 'error'
      return this.failed(result, notify)
    } finally {
      this.opening = undefined
    }
    if (this.closed) throw new Error()
    result.version = info.version
    result.capabilities.readHistory = client.readHistory
    result.capabilities.nativeDelete = client.canDelete
    result.capabilities.audio = client.models.audio
    result.capabilities.image = client.models.image
    const snapshot = { status: result, client, instance: info.instance }
    this.current = snapshot
    const lost = (error?: unknown) => {
      if (this.closed || this.current !== snapshot) return
      client.close()
      this.failed({ ...result, state: error instanceof LoginRequired ? 'needs_login' : 'error' }, true)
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
