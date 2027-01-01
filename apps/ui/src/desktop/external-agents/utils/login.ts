import { nativeProviders } from '@gugu/external-agents/contracts'
import { local } from './locale'
import type { ExternalAgentConnection, ExternalAgentDriverId } from '../types'

export function manual(id: ExternalAgentDriverId) {
  return id !== 'gugu' && nativeProviders[id].activation === 'manual'
}

export function loginLabel(conn: ExternalAgentConnection) {
  const { state } = conn
  if (conn.driverId === 'minimax') {
    if (state === 'error') return local('重试', 'Retry', '再試行')
    if (state === 'needs_login') return local('重新登录', 'Sign in again', '再ログイン')
    return local('登录', 'Sign in', 'ログイン')
  }
  if (!manual(conn.driverId)) return local('连接', 'Connect', '接続')
  if (state === 'error') return local('重试', 'Retry', '再試行')
  if (state === 'needs_login') return local('重新登录', 'Sign in again', '再ログイン')
  if (conn.driverId === 'antigravity') return local('Google 登录', 'Google login', 'Google ログイン')
  return local('微信登录', 'WeChat login', 'WeChat ログイン')
}
