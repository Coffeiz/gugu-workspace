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
  ExternalMessage,
  ExternalSessionDetail,
  ExternalSessionSummary,
  ExternalToolCard,
} from './types'

import { sidebarPhase, type SidebarPhase } from '@/components/common/gugu-chat/sessions/sessionLifecycle'

export function guguListState(phase: SidebarPhase): ExternalDeliveryState {
  if (phase === 'waiting_confirmation') return 'waiting'
  return phase === 'running' || phase === 'stopping' ? phase : 'completed'
}

const GUGU_ID_PREFIX = 'gugu:'

// 缓存 list 接口返回的真实标题与工作区，避免 history 返回的 session 字段缺失时显示占位文本。
const sessionMetaCache = new Map<number, { title: string; workspace: string }>()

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
    sessionMetaCache.set(session.id, { title, workspace })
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

export async function getRealGuguSession(sessionId: string): Promise<ExternalSessionDetail | null> {
  const numericId = parseGuguSessionId(sessionId)
  if (!numericId) return null
  const page = await requestDesktopAgentSessions({ action: 'history', id: numericId })
  const cached = sessionMetaCache.get(numericId)

  const messages: ExternalMessage[] = []
  for (const msg of page.messages) {
    if (msg.role === 'user') {
      messages.push({
        id: `gugu-msg-${msg.id}`,
        role: 'user',
        text: msg.text || '',
        createdAt: msg.createdAt || new Date().toISOString(),
      })
      continue
    }

    const timelineTools: ExternalToolCard[] = (msg.toolTimeline ?? []).map((item, idx) => {
      const rec = item as unknown as Record<string, unknown>
      const statusRaw = String(rec.toolStatus ?? rec.status ?? 'completed')
      const status: ExternalToolCard['status'] =
        statusRaw === 'running' ? 'running' : statusRaw === 'error' || statusRaw === 'failed' ? 'failed' : 'completed'
      return {
        toolId: String(rec.id ?? rec.toolCallId ?? `${msg.id}-tool-${idx}`),
        title: String(rec.label ?? rec.toolName ?? rec.name ?? '工具调用'),
        summary: status === 'running' ? '执行中…' : status === 'failed' ? '失败' : undefined,
        status,
        updatedAt: String(rec.createdAt ?? msg.createdAt ?? new Date().toISOString()),
      }
    })

    const timelineText = (msg.assistantTimeline ?? [])
      .map(item => (item as unknown as { text?: string }).text?.trim() ?? '')
      .filter(Boolean)
      .join('\n\n')
    const finalText = msg.text?.trim() || timelineText
    if (!finalText && !timelineTools.length) continue

    messages.push({
      id: `gugu-msg-${msg.id}`,
      role: 'assistant',
      text: finalText,
      createdAt: msg.createdAt || new Date().toISOString(),
      tools: timelineTools.length ? timelineTools : undefined,
    })
  }

  const lastMsg = messages[messages.length - 1]
  const sessionObj = page.session as { title?: string; workspaceName?: string | null; isRunning?: boolean } | undefined
  const waiting = [...page.interactions ?? [], ...page.messages.flatMap(message => message.interactions ?? [])]
    .some(item => item.resolved === false && !item.expired)
  const isRunning = Boolean(page.active || sessionObj?.isRunning)
  const title = sessionObj?.title?.trim() || cached?.title || `咕咕会话 #${numericId}`
  const workspace = sessionObj?.workspaceName?.trim() || cached?.workspace || ''

  return {
    id: sessionId,
    driverId: 'gugu',
    nativeSessionId: `#${numericId}`,
    title,
    workspace,
    state: waiting ? 'waiting' : isRunning ? 'running' : 'completed',
    updatedAt: lastMsg?.createdAt || new Date().toISOString(),
    messageCount: messages.length,
    hasPendingInteraction: waiting,
    lastPreview: lastMsg ? lastMsg.text.replace(/\s+/g, ' ').slice(0, 80) : '',
    messages,
    pendingInteraction: null,
  }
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
  sessionMetaCache.set(created.id, { title: sessionTitle, workspace })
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
    sessionMetaCache.delete(numericId)
  }
}

export async function renameRealGuguSession(id: string, title: string) {
  const key = parseGuguSessionId(id)
  if (key === null) throw new Error()
  await renameDesktopChatSession(key, title)
  const meta = sessionMetaCache.get(key)
  if (meta) meta.title = title
}
