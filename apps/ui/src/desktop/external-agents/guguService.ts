import {
  cancelDesktopChatSession,
  createDesktopChatSession,
  deleteDesktopChatSession,
  listDesktopChatSessions,
} from '../shell/agent-chat'
import {
  requestDesktopAgentSessions,
  streamDesktopAgentMessage,
} from '../shell/agent-session-transport'
import type {
  ExternalAgentConnection,
  ExternalAgentsEvent,
  ExternalDeliveryState,
  ExternalMessage,
  ExternalSessionDetail,
  ExternalSessionSummary,
  ExternalToolCard,
} from './types'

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

function formatGuguSessionId(id: number): string {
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
    const state: ExternalDeliveryState = session.isRunning ? 'running' : 'completed'
    return {
      id: formatGuguSessionId(session.id),
      driverId: 'gugu',
      nativeSessionId: `#${session.id}`,
      title,
      workspace,
      state,
      updatedAt,
      messageCount: 0,
      hasPendingInteraction: false,
      lastPreview: session.isRunning ? '正在回复…' : '',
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
  const isRunning = Boolean(page.active || sessionObj?.isRunning)
  const title = sessionObj?.title?.trim() || cached?.title || `咕咕会话 #${numericId}`
  const workspace = sessionObj?.workspaceName?.trim() || cached?.workspace || ''

  return {
    id: sessionId,
    driverId: 'gugu',
    nativeSessionId: `#${numericId}`,
    title,
    workspace,
    state: isRunning ? 'running' : 'completed',
    updatedAt: lastMsg?.createdAt || new Date().toISOString(),
    messageCount: messages.length,
    hasPendingInteraction: false,
    lastPreview: lastMsg ? lastMsg.text.replace(/\s+/g, ' ').slice(0, 80) : '',
    messages,
    pendingInteraction: null,
  }
}

export async function createRealGuguSession(title?: string): Promise<ExternalSessionDetail> {
  const created = await createDesktopChatSession(title?.trim() || '新对话')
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

const activeControllers = new Map<string, AbortController>()

export async function sendRealGuguMessage(
  sessionId: string,
  text: string,
  onEvent: (event: ExternalAgentsEvent) => void,
): Promise<void> {
  const numericId = parseGuguSessionId(sessionId)
  if (!numericId) throw new Error('无效的咕咕会话 ID')

  const controller = new AbortController()
  activeControllers.set(sessionId, controller)
  const assistantId = `gugu-stream-${Date.now()}`
  const userMsg: ExternalMessage = {
    id: `gugu-user-${Date.now()}`,
    role: 'user',
    text,
    createdAt: new Date().toISOString(),
  }

  onEvent({ type: 'message.completed', sessionId, message: userMsg })
  onEvent({ type: 'state.changed', sessionId, state: 'running' })

  let built = ''
  try {
    await streamDesktopAgentMessage(
      {
        action: 'send',
        id: numericId,
        text,
        operationId: `ea-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      },
      chunk => {
        if (!chunk) return
        built += chunk
        onEvent({ type: 'message.delta', sessionId, messageId: assistantId, text: chunk })
      },
      controller.signal,
    )
    const assistantMsg: ExternalMessage = {
      id: assistantId,
      role: 'assistant',
      text: built,
      createdAt: new Date().toISOString(),
    }
    if (built) onEvent({ type: 'message.completed', sessionId, message: assistantMsg })
    onEvent({ type: 'run.completed', sessionId, state: 'completed' })
  } catch (error) {
    if (controller.signal.aborted) {
      onEvent({ type: 'run.cancelled', sessionId, state: 'cancelled' })
      return
    }
    onEvent({
      type: 'run.failed',
      sessionId,
      state: 'failed',
      errorMessage: error instanceof Error ? error.message : '发送失败',
    })
  } finally {
    activeControllers.delete(sessionId)
  }
}

export async function cancelRealGuguSession(sessionId: string): Promise<void> {
  activeControllers.get(sessionId)?.abort()
  activeControllers.delete(sessionId)
  const numericId = parseGuguSessionId(sessionId)
  if (numericId) await cancelDesktopChatSession(numericId)
}

export async function deleteRealGuguSession(sessionId: string): Promise<void> {
  const numericId = parseGuguSessionId(sessionId)
  if (numericId) {
    await deleteDesktopChatSession(numericId)
    sessionMetaCache.delete(numericId)
  }
}
