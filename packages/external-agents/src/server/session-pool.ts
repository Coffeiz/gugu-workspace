import { nativeProviders, type NativeDriver } from '../shared/ui.js'
import { acpProviders } from './drivers/acp/providers.js'
import { NativeDriverClient } from './drivers/native.js'

type HistoryTarget = { driver: NativeDriver; instance: string; workspace: string; identity: string }

function needsWorkspace(id: NativeDriver) {
  return id !== 'codex' && acpProviders[id].workspaceProcess === true
}

function historyScope(target: HistoryTarget) {
  if (needsWorkspace(target.driver))
    return JSON.stringify([target.workspace, target.identity])
}

// 每个驱动仅预热一个尚未绑定会话、没有 MCP 授权的执行进程。取走后永不放回。
export class SessionPool {
  constructor(private codex?: import('./codex-home.js').CodexHome,
    private discovery?: import('./discovery/index.js').Discovery) {}
  private idle = new Map<NativeDriver, {
    client: NativeDriverClient
    instance: string
    scope?: string
    ready: boolean
    opening: Promise<void>
    timer: NodeJS.Timeout
  }>()

  discard(id: NativeDriver) {
    const entry = this.idle.get(id)
    if (!entry) return
    this.idle.delete(id)
    clearTimeout(entry.timer)
    entry.client.close()
  }

  close() {
    for (const id of this.idle.keys()) this.discard(id)
  }

  warm(id: NativeDriver, instance: string, version: string) {
    // 需要主动登录或指定进程目录的驱动，不能在探测时启动通用执行进程。
    if (nativeProviders[id].activation === 'manual' || needsWorkspace(id)) return
    this.prepare(id, instance, version)
  }

  warmAfterHistory(target: HistoryTarget, version: string) {
    const scope = historyScope(target)
    if (!scope) return this.warm(target.driver, target.instance, version)
    const idle = this.idle.get(target.driver)
    if (idle && (idle.scope !== scope || idle.instance !== target.instance)) this.discard(target.driver)
    this.prepare(target.driver, target.instance, version, scope, target.workspace)
  }

  private prepare(id: NativeDriver, instance: string, version: string, scope?: string, workspace?: string) {
    if (this.idle.has(id)) return
    const client = new NativeDriverClient(id, undefined, undefined, this.codex, this.discovery)
    const discard = () => {
      if (this.idle.get(id)?.client === client) this.discard(id)
    }
    const timer = setTimeout(discard, 600000)
    timer.unref()
    const entry = { client, instance, scope, ready: false, opening: Promise.resolve(), timer }
    this.idle.set(id, entry)
    client.onDisconnect = discard
    entry.opening = client.probe(false, workspace).then(info => {
      if (info.instance !== instance || info.version !== version || !client.usable) discard()
      else entry.ready = true
    }, discard)
  }

  // 首次进入页面时，历史读取可能恰好赶上预热，避免再启动一个相同的进程。
  async takeForHistory(target: HistoryTarget) {
    const id = target.driver
    const entry = this.idle.get(id)
    if (!entry || entry.instance !== target.instance || entry.scope !== historyScope(target)) return
    if (!entry.ready) await entry.opening
    if (this.idle.get(id) === entry) return this.take(id, entry.scope)
  }

  take(id: NativeDriver, scope?: string) {
    const entry = this.idle.get(id)
    if (!entry?.ready || entry.scope !== scope) return
    this.idle.delete(id)
    clearTimeout(entry.timer)
    entry.client.onDisconnect = undefined
    return entry.client
  }
}
