import type {
  ExternalAgentConnectionState,
  ExternalAgentDriverId,
  ExternalDeliveryState,
} from '../types'

export const DRIVER_LABELS: Record<ExternalAgentDriverId, string> = {
  gugu: '咕咕',
  codex: 'Codex',
  antigravity: 'Antigravity',
}

export const CONNECTION_STATE_LABELS: Record<ExternalAgentConnectionState, string> = {
  available: '可用',
  needs_login: '待登录',
  not_installed: '未安装',
  incompatible: '不兼容',
  error: '异常',
}

export const DELIVERY_STATE_LABELS: Record<ExternalDeliveryState, string> = {
  idle: '空闲',
  recorded: '已登记',
  running: '执行中',
  waiting: '等待交互',
  stopping: '停止中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已停止',
  unknown: '状态未知',
}

/** 列表行仅显示非默认状态，保持与 GuguChat 会话列表相同的视觉密度。 */
export const SESSION_LIST_STATE_LABELS: Partial<Record<ExternalDeliveryState, string>> = {
  recorded: '已登记',
  running: '执行中',
  waiting: '待确认',
  stopping: '停止中',
  failed: '失败',
  cancelled: '已停止',
  unknown: '待核对',
}

export function formatRelativeTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60_000)
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟前`
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export function workspaceShortName(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  const parts = trimmed.split('/')
  return parts[parts.length - 1] || path
}
