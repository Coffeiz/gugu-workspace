import { local } from './utils/locale'
import type { DesktopReply } from '@gugu/core/desktop'
import type { ModelChoice, NativeDriver, Command, UsageSnapshot, ExternalAgentConnection, ExternalSessionDetail, ExternalSessionSummary } from './types'

type Bridge = {
  invoke(command: Command): Promise<DesktopReply<unknown>>
  subscribe(callback: (id: string) => void): () => void
}

export function createExternalClient() {
  const bridge = (window as Window & { guguExternalAgents?: Bridge }).guguExternalAgents
  async function request<T>(command: Command): Promise<T> {
    if (!bridge) throw new Error('请在桌面应用内连接本机智能体')
    const response = await bridge.invoke(command)
    if (response.ok === false) throw new Error(response.error.message)
    return response.result as T
  }
  return {
    subscribe: bridge?.subscribe,
    historyReference: (id: string, message: string, reference: string) =>
      request<string | null>({ action: 'historyReference', id, message, reference }),
    viewedImage: (id: string, path: string) =>
      request<{ mimeType: string; data: string } | null>({ action: 'viewedImage', id, path }),
    queueMedia: (id: string, key: number, version: number, index: number) =>
      request<{ type: 'image' | 'audio'; mimeType: string; data: string } | null>({ action: 'queueMedia', id, key, version, index }),
    queueTake: (id: string, key: number, version: number) =>
      request<{ text: string; files: import('./types').MediaContent[]; references: string[] } | null>({ action: 'queueTake', id, key, version }),
    configure: (driverId: NativeDriver, option: 'enabled' | 'showUsage', enabled: boolean) =>
      request<void>({ action: 'configure', driverId, option, enabled, confirmed: option === 'enabled' && !enabled }),
    signOut: () => request<void>({ action: 'signOut', driverId: 'antigravity', confirmed: true }),
    models: (driverId: NativeDriver) => request<ModelChoice[]>({ action: 'models', driverId }),
    usage: (driverId: NativeDriver, force = false) => request<UsageSnapshot | undefined>({ action: 'usage', driverId, force }),
    list: () => (bridge ? request<ExternalSessionSummary[]>({ action: 'list' }) : Promise.resolve([])),
    syncCatalog: (driverId: NativeDriver, force = false) =>
      request<void>({ action: 'catalog', driverId, force }),
    installations: (driverId: NativeDriver) =>
      request<{ options: { key: string; path: string; kind: 'desktop' | 'cli' }[]; selected: string; current?: string }>({ action: 'installations', driverId }),
    selectInstallation: (driverId: NativeDriver, key: string) =>
      request<boolean>({ action: 'selectInstallation', driverId, key }),
    locate: (driverId: NativeDriver) => request<boolean>({ action: 'locate', driverId }),
    cached: (driverId: NativeDriver) => request<ExternalAgentConnection>({ action: 'probe', driverId, cached: true }),
    probe: (driverId: NativeDriver, force = false, login = false) =>
      request<ExternalAgentConnection>({ action: 'probe', driverId, force, login }),
    setMcp: (driverId: NativeDriver, enabled: boolean) =>
      request<boolean>({ action: 'mcp', driverId, enabled }),
    async deleteSession(id: string, missingOnly = false) {
      const reply = await request<{ status: 'writer_busy' | 'pending' } | undefined>({
        action: 'delete',
        id,
        confirmed: true,
        ...(missingOnly && { missingOnly: true as const }),
      })
      if (reply?.status === 'pending')
        throw new Error(local(
          '原生会话仍存在，请先核对执行结果。',
          'The original session still exists. Check the previous result first.',
          '元の会話が存在します。先に実行結果を確認してください。',
        ))
      return reply?.status
    },
    async removeLocal(id: string, sessionNumber: number, updatedAt: string) {
      const result = await request<{ status: 'removed' }>({
        action: 'removeLocal', id, sessionNumber, updatedAt, confirmed: true,
      })
      if (result?.status !== 'removed') throw new Error(local(
        '请重启咕咕以加载新版会话管理功能。', 'Restart Gugu to update session management.',
        '会話管理を更新するため、Gugu を再起動してください。',
      ))
    },
    detail: (command: Exclude<Command, { action: 'configure' | 'signOut' | 'models' | 'usage' | 'probe' | 'mcp' | 'list' | 'catalog' | 'delete' | 'removeLocal' | 'historyReference' | 'viewedImage' | 'queueMedia' | 'queueTake' }>) =>
      request<ExternalSessionDetail>(command),
  }
}
