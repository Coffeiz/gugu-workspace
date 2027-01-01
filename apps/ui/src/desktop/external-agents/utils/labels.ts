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
  get unchecked() { return local('待检测', 'Not checked', '未確認') },
  get available() { return label('可用') },
  get installed() { return local('已安装', 'Installed', 'インストール済み') },
  get needs_login() { return label('待登录') },
  get not_installed() { return label('未安装') },
  get incompatible() { return label('不兼容') },
  get error() { return label('异常') },
}

/** 列表行仅显示非默认状态，保持与 GuguChat 会话列表相同的视觉密度。 */
export const SESSION_LIST_STATE_LABELS: Partial<Record<ExternalDeliveryState, string>> = {
  get stopping() { return label('停止中') },
  get failed() { return label('失败') },
  get unknown() { return label('恢复中') },
}
