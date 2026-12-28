import type { ApprovalMode, NativeDriver } from '../shared/ui.js'
import { acpProviders } from './drivers/acp/providers.js'
import { NativeDriverClient } from './drivers/native.js'

/** 预热空进程与已绑定会话保活共用的空闲回收时长（30 分钟）。 */
export const SESSION_IDLE_TTL_MS = 30 * 60 * 1000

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

// 统一管理两类空闲执行进程：未绑定的预热进程（每驱动 1 个）与已绑定会话的保活进程（按会话 TTL 回收）。
export class SessionPool {
  constructor(private codex?: import('./codex-home.js').CodexHome,
    private discovery?: import('./discovery/index.js').Discovery,
    private idleTtlMs = SESSION_IDLE_TTL_MS) {}
  private idle = new Map<NativeDriver, {
    client: NativeDriverClient
    instance: string
    scope?: string
    ready: boolean
    opening: Promise<void>
    timer: NodeJS.Timeout
  }>()
  private bound = new Map<string, {
    client: NativeDriverClient
    scope: WarmSessionScope
    timer: NodeJS.Timeout
  }>()

  discard(id: NativeDriver) {
    const entry = this.idle.get(id)
    if (entry) {
      this.idle.delete(id)
      clearTimeout(entry.timer)
      entry.client.close()
    }
    for (const [sessionId, session] of this.bound) {
      if (session.scope.driver === id) this.discardSession(sessionId)
    }
  }

  discardSession(sessionId: string) {
    const entry = this.bound.get(sessionId)
    if (!entry) return
    this.bound.delete(sessionId)
    clearTimeout(entry.timer)
    entry.client.onDisconnect = undefined
    entry.client.close()
  }

  parkSession(sessionId: string, client: NativeDriverClient, scope: WarmSessionScope) {
    this.discardSession(sessionId)
    if (!client.usable) {
      client.close()
      return
    }
    const discard = () => {
      if (this.bound.get(sessionId)?.client === client) this.discardSession(sessionId)
    }
    const timer = setTimeout(discard, this.idleTtlMs)
    timer.unref()
    client.onDisconnect = discard
    this.bound.set(sessionId, { client, scope, timer })
  }

  takeSession(sessionId: string, scope: WarmSessionScope) {
    const entry = this.bound.get(sessionId)
    if (!entry) return
    if (!sameScope(entry.scope, scope) || !entry.client.usable) {
      this.discardSession(sessionId)
      return
    }
    this.bound.delete(sessionId)
    clearTimeout(entry.timer)
    entry.client.onDisconnect = undefined
    return entry.client
  }

  close() {
    for (const id of this.idle.keys()) this.discard(id)
    for (const sessionId of this.bound.keys()) this.discardSession(sessionId)
  }

  warm(id: NativeDriver, instance: string, version: string) {
    // 仅在管理连接确认身份后预热。指定进程目录的驱动需等待工作区。
    if (needsWorkspace(id)) return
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
    const timer = setTimeout(discard, this.idleTtlMs)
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
