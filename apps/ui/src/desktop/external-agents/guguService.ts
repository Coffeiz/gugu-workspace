import {
  renameDesktopChatSession,
  createDesktopChatSession,
  deleteDesktopChatSession,
  listDesktopChatSessions,
} from '../shell/agent-chat'
import {
  requestDesktopAgentSessions,
} from '../shell/agent-session-transport'
import type {
  ExternalAgentConnection,
  ExternalDeliveryState,
  ExternalSessionDetail,
  ExternalSessionSummary,
} from './types'

import { sidebarPhase, type SidebarPhase } from '@/components/common/chat/sessions/sessionLifecycle'

export function guguListState(phase: SidebarPhase): ExternalDeliveryState {
  if (phase === 'waiting_confirmation') return 'waiting'
  return phase === 'running' || phase === 'stopping' ? phase : 'completed'
}

const GUGU_ID_PREFIX = 'gugu:'

export function isGuguSessionId(sessionId: string): boolean {
  return sessionId.startsWith(GUGU_ID_PREFIX)
}

function parseGuguSessionId(sessionId: string): number | null {
  if (!isGuguSessionId(sessionId)) return null
  const value = Number(sessionId.slice(GUGU_ID_PREFIX.length))
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

export function formatGuguSessionId(id: number): string {
  return `${GUGU_ID_PREFIX}${id}`
}

export function createGuguConnection(state: ExternalAgentConnection['state'] = 'available'): ExternalAgentConnection {
  return {
    driverId: 'gugu',
    displayName: '咕咕',
    cliCommand: '内置会话',
    state,
    statusMessage: state === 'available' ? '已接入真实 GuguChat 会话' : '当前无法连接内置 GuguChat 服务',
    lastCheckedAt: new Date().toISOString(),
    installHint: '内置咕咕智能体无需额外安装。',
    capabilities: {
      discover: true,
      readHistory: true,
      resume: true,
      cancel: true,
      permission: true,
      question: true,
      modelSelect: false,
      image: false,
      audio: false,
      embeddedContext: false,
    },
  }
}

export async function listRealGuguSessions(): Promise<ExternalSessionSummary[]> {
  const rows = await listDesktopChatSessions()
  return rows.map(session => {
    const title = session.title?.trim() || `咕咕会话 #${session.id}`
    const workspace = session.workspaceName?.trim() || ''
    const updatedAt = session.updatedAt || new Date().toISOString()
    const state = guguListState(sidebarPhase(session))
    return {
      id: formatGuguSessionId(session.id),
      sessionNumber: session.id,
      driverId: 'gugu',
      nativeSessionId: `#${session.id}`,
      guguSource: session.source,
      guguGroup: session.chatType === 'group',
      lastAssistantId: session.lastAssistantId,
      title,
      workspace,
      state,
      updatedAt,
      messageCount: 0,
      hasPendingInteraction: state === 'waiting',
      lastPreview: state === 'running' ? '正在回复…' : '',
    }
  })
}

export async function selectGuguModel(sessionId: string, modelId: string) {
  const id = parseGuguSessionId(sessionId)
  if (!id) throw new Error('会话无效')
  await requestDesktopAgentSessions({ action: 'model', id, modelId })
}

export async function createRealGuguSession(title?: string, approval?: 'auto' | 'confirm'): Promise<ExternalSessionDetail> {
  const created = await createDesktopChatSession(title?.trim() || '新对话', undefined, approval)
  const sessionTitle = created.title?.trim() || `咕咕会话 #${created.id}`
  const workspace = created.workspaceName?.trim() || ''
  return {
    id: formatGuguSessionId(created.id),
    driverId: 'gugu',
    nativeSessionId: `#${created.id}`,
    title: sessionTitle,
    workspace,
    state: 'idle',
    updatedAt: created.updatedAt || new Date().toISOString(),
    messageCount: 0,
    hasPendingInteraction: false,
    lastPreview: '',
    messages: [],
    pendingInteraction: null,
  }
}

export async function deleteRealGuguSession(sessionId: string): Promise<void> {
  const numericId = parseGuguSessionId(sessionId)
  if (numericId) {
    await deleteDesktopChatSession(numericId)
  }
}

export async function renameRealGuguSession(id: string, title: string) {
  const key = parseGuguSessionId(id)
  if (key === null) throw new Error()
  await renameDesktopChatSession(key, title)
}
