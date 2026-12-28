import { nativeProviders } from '@gugu/external-agents/contracts'
import { label, local } from './locale'
import type {
  ExternalAgentConnectionState,
  ExternalAgentDriverId,
  ExternalDeliveryState,
} from '../types'

export function driverLabel(id: ExternalAgentDriverId) {
  return id === 'gugu' ? label('咕咕') : nativeProviders[id].name
}

export const CONNECTION_STATE_LABELS: Record<ExternalAgentConnectionState, string> = {
  get available() { return label('可用') },
  get installed() { return local('已安装', 'Installed', 'インストール済み') },
  get needs_login() { return label('待登录') },
  get not_installed() { return label('未安装') },
  get incompatible() { return label('不兼容') },
  get error() { return label('异常') },
}

/** 列表行仅显示非默认状态，保持与 GuguChat 会话列表相同的视觉密度。 */
export const SESSION_LIST_STATE_LABELS: Partial<Record<ExternalDeliveryState, string>> = {
  get waiting() { return label('待确认') },
  get stopping() { return label('停止中') },
  get failed() { return label('失败') },
  get cancelled() { return label('已停止') },
  get unknown() { return label('恢复中') },
}

export function formatRelativeTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60_000)
  if (diffMin < 1) return label('刚刚')
  if (diffMin < 60) return local(`${diffMin} 分钟前`,`${diffMin} min ago`,`${diffMin} 分前`)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}
