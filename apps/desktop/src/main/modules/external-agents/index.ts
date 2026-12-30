import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { externalChannel, nativeDrivers, nativeProviders, type Command } from '@gugu/external-agents/contracts'
import type { ExternalService, ExternalDirectory, LocalTools } from '@gugu/external-agents/server'
import type { RuntimeLog } from '@gugu/log/runtime'
import { DesktopError } from '../../core-host.js'

interface DesktopAgentPorts {
  report: RuntimeLog
  tools: Omit<LocalTools, 'check'>
  pickClient(name: string): Promise<string | undefined>
  owner: string
  directory: string
  calendar(): Promise<import('@gugu/core/desktop').DesktopCalendarEvent[]>
  resolveHistoryFile(path: string): Promise<{ id: string; kind: string } | null>
  resolveDrop(id: string): Promise<{ path: string; type?: string } | null>
  available(): boolean
  resolve(id: string): Promise<{ path: string; identity: string; name?: string }>
  publish(update: { id: string; delivery: string; seq: number; generation: string }): void
}

// 每个桌面账号共享一个实例。后台恢复和页面请求共用账本。
export function desktopExternalAgents(ports: DesktopAgentPorts) {
  let active: ExternalService | undefined
  let hub: ExternalDirectory | undefined
  let disposed = false
  function check() {
    if (disposed || !ports.available()) throw new DesktopError('closed', '工作区已关闭')
  }
  async function resolve(id: string) {
    check()
    if (id !== 'personal' && !/^desktop:[a-f0-9-]{36}$/.test(id))
      throw new DesktopError('forbidden', '请选择已授权的工作区')
    const root = await ports.resolve(id)
    check()
    return { path: realpathSync(root.path), identity: root.identity, name: root.name }
  }
  const ledger = join(ports.directory, 'external-agents.db')
  async function ensure(validate = check) {
    validate()
    if (!active) {
      const { migrateExternalAgents } = await import('@gugu/database/sqlite/external-agents')
      const { ExternalService, Registry, ExternalDirectory } = await import('@gugu/external-agents/server')
      validate()
      // 并发的列表和探测可能在模块加载期间完成初始化。
      if (!active) {
        const db = new DatabaseSync(ledger, { timeout: 1500 })
        try {
          migrateExternalAgents(db, 'apply')
          const store = new Registry(db, ports.owner)
          active = new ExternalService(
            store,
            resolve,
            (id, delivery, seq, generation) => {
              if (!disposed && ports.available()) ports.publish({ id, delivery, seq, generation })
            },
            ports.resolveDrop,
            check,
            failure => ports.report('external.probe_failed', { externalProbe: failure }),
            ports.resolveHistoryFile,
            ports.calendar,
            failure => ports.report('external.creation_failed', { externalCreation: failure }),
          )
          hub = new ExternalDirectory(store, active, { ...ports.tools, check })
          active.onWaitChange = target => {
            if (!disposed && ports.available())
              void ports.tools.inbox?.({ op: 'wait_changed', target }).catch(() => undefined)
          }
          active.accessFor = (id) => hub?.access(id)
          hub.startWakes()
          hub.resumeInbox()
        } catch (error) {
          db.close()
          throw error
        }
      }
    }
  }
  return {
    hasActiveWork: () => active?.hasActiveWork() ?? false,
    async resetApprovalsForAccountSwitch() {
      if (!active && !existsSync(ledger)) return
      // 切换期间已停止接收页面请求，旧账号账本仍需在关闭前撤销授权。
      await ensure(() => {
        if (disposed) throw new DesktopError('closed', '工作区已关闭')
      })
      active!.resetApprovals()
    },
    setMemoryPressure: (level: number) => active?.setMemoryPressure(level),
    sweepIdleProcesses: () => active?.sweepIdleProcesses(),
    async startRecovery() {
      if (disposed || !ports.available()) return
      await ensure()
      await active?.preconnect()
    },
    async createFromCli({ confirmed, request }: Record<string, unknown>) {
      if (confirmed !== true || !request || typeof request !== 'object' || Array.isArray(request))
        throw new DesktopError('invalid_request', '需要明确确认创建会话')
      const op = ports.tools.collaboration?.('agent_create', request as Record<string, unknown>)
      if (op?.action !== 'createSession') throw new DesktopError('invalid_request', '创建参数无效')
      await ensure()
      const value = await hub!.route(op.name, op.args, randomUUID(), check, {
        cli: true, validateSend: check, write: async (_summary, force) => !force,
        settings: async () => false, detail: async () => false, root: async () => { throw new Error() },
      })
      return ports.tools.result?.('agent_create', value) ?? value
    },
    async route(params: Record<string, unknown>, signal?: AbortSignal) {
      // 请求在读取原生历史期间可能已超时或被用户取消，登记投递前必须再次检查。
      const valid = () => {
        check()
        signal?.throwIfAborted()
      }
      await ensure(valid)
      if (
        typeof params.name !== 'string' ||
        typeof params.key !== 'string' ||
        !params.args ||
        typeof params.args !== 'object'
      )
        throw new Error()
      const source = params.source as { session_id: number; title: string; runId?: string } | undefined
      if (params.name === 'session_send' && (!source || !Number.isSafeInteger(source.session_id) ||
          source.session_id <= 0 || typeof source.title !== 'string')) throw new Error('来源会话无效')
      const args = params.args as Record<string, unknown>
      // 回报通过共享收件箱的可信派单关系核验原 IM，不从工具参数接收回信地址。
      return hub!.route(params.name, args, params.key, valid, undefined,
        source && { sessionNumber: source.session_id, sessionTitle: source.title, driverId: 'gugu' }, source?.runId)
    },
    close() {
      disposed = true
      hub?.close()
      active?.close()
      active = undefined
    },
    handlers: {
      [externalChannel]: async (command: unknown) => {
        await ensure()
        if (command && typeof command === 'object' && 'action' in command && ['locate', 'installations', 'selectInstallation'].includes(String(command.action))) {
          const id = nativeDrivers.find(key => 'driverId' in command && key === command.driverId)
          if (!id) throw new DesktopError('invalid_request', '不支持的客户端')
          if (command.action === 'installations') {
            const result = await active!.installations(id)
            check()
            return result
          }
          if (command.action === 'selectInstallation') {
            if (!('key' in command) || typeof command.key !== 'string' || !/^(?:[a-f0-9]{64})?$/.test(command.key))
              throw new DesktopError('invalid_request', '客户端选项无效')
            await active!.selectInstallation(id, command.key, check, true)
            return true
          }
          const file = await ports.pickClient(nativeProviders[id].name)
          check()
          if (!file) return false
          await active!.selectInstallation(id, file, check)
          return true
        }
        const result = await active!.invoke(command as Command, check)
        check()
        return result
      },
    },
  }
}
