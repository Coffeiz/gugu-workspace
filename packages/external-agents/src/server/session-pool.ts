import type { ApprovalMode, NativeDriver } from '../shared/ui.js'
import { acpProviders } from './drivers/acp/providers.js'
import { IdleResources } from './idle-resources.js'
import { NativeDriverClient } from './drivers/native.js'

/** 预热空进程与已绑定会话保活共用的空闲回收时长（10 分钟）。 */
export const SESSION_IDLE_TTL_MS = 10 * 60 * 1000

type HistoryTarget = { driver: NativeDriver; instance: string; workspace: string; identity: string }

export interface WarmSessionScope {
  driver: NativeDriver
  instance: string
  workspace: string
  identity: string
  approval: ApprovalMode
  mcpEnabled: boolean
  mcpGeneration: string
}

function sameScope(a: WarmSessionScope, b: WarmSessionScope) {
  return a.driver === b.driver
    && a.instance === b.instance
    && a.workspace === b.workspace
    && a.identity === b.identity
    && a.approval === b.approval
    && a.mcpEnabled === b.mcpEnabled
    && a.mcpGeneration === b.mcpGeneration
}

function needsWorkspace(id: NativeDriver) {
  return id !== 'codex' && acpProviders[id].workspaceProcess === true
}

function historyScope(target: HistoryTarget) {
  if (needsWorkspace(target.driver))
    return JSON.stringify([target.workspace, target.identity])
}

type IdleProcess = {
  client: NativeDriverClient
  instance: string
  scope?: string
  ready: boolean
  opening: Promise<void>
}

type BoundProcess = { client: NativeDriverClient; scope: WarmSessionScope }

function closeClient({ client }: { client: NativeDriverClient }) {
  client.onDisconnect = undefined
  client.close()
}

export class SessionPool {
  private readonly idle: IdleResources<NativeDriver, IdleProcess>
  private readonly bound: IdleResources<string, BoundProcess>

  constructor(private codex?: import('./codex-home.js').CodexHome,
    private discovery?: import('./discovery/index.js').Discovery,
    idleTtlMs = SESSION_IDLE_TTL_MS) {
    this.idle = new IdleResources<NativeDriver, IdleProcess>(1, idleTtlMs, closeClient)
    this.bound = new IdleResources<string, BoundProcess>(3, idleTtlMs, closeClient)
  }

  discard(id: NativeDriver) {
    this.idle.discard(id)
    this.bound.discardWhere(session => session.scope.driver === id)
  }

  discardSession(sessionId: string) {
    this.bound.discard(sessionId)
  }

  parkSession(sessionId: string, client: NativeDriverClient, scope: WarmSessionScope) {
    this.discardSession(sessionId)
    if (this.pressure >= 2 || !client.usable) {
      closeClient({ client })
      return
    }
    const entry = { client, scope }
    client.onDisconnect = () => {
      if (this.bound.peek(sessionId) === entry) this.discardSession(sessionId)
    }
    this.bound.park(sessionId, entry)
  }

  takeSession(sessionId: string, scope: WarmSessionScope) {
    const entry = this.bound.take(sessionId)
    if (!entry) return
    if (!sameScope(entry.scope, scope) || !entry.client.usable) {
      closeClient(entry)
      return
    }
    entry.client.onDisconnect = undefined
    return entry.client
  }

  sweep() {
    this.idle.sweep()
    this.bound.sweep()
  }

  private pressure = 0

  setPressure(level: number) {
    this.pressure = level
    if (level) this.idle.clear()
    if (level >= 2) this.bound.clear()
  }

  close() {
    this.idle.clear()
    this.bound.clear()
  }

  warm(id: NativeDriver, instance: string, version: string) {
    // 仅在管理连接确认身份后预热。指定进程目录的驱动需等待工作区。
    if (needsWorkspace(id)) return
    this.prepare(id, instance, version)
  }

  warmAfterHistory(target: HistoryTarget, version: string) {
    const scope = historyScope(target)
    if (!scope) return
    const idle = this.idle.peek(target.driver)
    if (idle && (idle.scope !== scope || idle.instance !== target.instance)) this.idle.discard(target.driver)
    this.prepare(target.driver, target.instance, version, scope, target.workspace)
  }

  private prepare(id: NativeDriver, instance: string, version: string, scope?: string, workspace?: string) {
    this.idle.sweep()
    if (this.pressure || this.idle.size > 0) return
    const client = new NativeDriverClient(id, undefined, undefined, this.codex, this.discovery)
    const entry: IdleProcess = { client, instance, scope, ready: false, opening: Promise.resolve() }
    const discard = () => {
      if (this.idle.peek(id) === entry) this.idle.discard(id)
    }
    this.idle.park(id, entry)
    client.onDisconnect = discard
    entry.opening = client.probe(false, workspace).then(info => {
      if (info.instance !== instance || info.version !== version || !client.usable) discard()
      else entry.ready = true
    }, discard)
  }

  // 首次进入页面时，历史读取可能恰好赶上预热，避免再启动一个相同的进程。
  async takeForHistory(target: HistoryTarget) {
    const id = target.driver
    const entry = this.idle.peek(id)
    if (!entry || entry.instance !== target.instance || entry.scope !== historyScope(target)) return
    if (!entry.ready) await entry.opening
    if (this.idle.peek(id) === entry) return this.take(id, entry.scope)
  }

  take(id: NativeDriver, scope?: string) {
    const entry = this.idle.peek(id)
    if (!entry?.ready || entry.scope !== scope) return
    if (!this.idle.take(id)) return
    entry.client.onDisconnect = undefined
    return entry.client
  }
}
