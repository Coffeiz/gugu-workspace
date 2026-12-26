import { computed, ref } from 'vue'
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import { errorMessage, showAppError, showAppSuccess } from '@/composables/core/useAppToast'
import { createMockExternalAgentsService } from '../mockService'
import type {
  CreateExternalSessionInput,
  ExternalAgentConnection,
  ExternalAgentDriverId,
  ExternalAgentsEvent,
  ExternalAgentsService,
  ExternalDeliveryState,
  ExternalMessage,
  ExternalSessionDetail,
  ExternalSessionSummary,
  ExternalToolCard,
} from '../types'

const BUSY_STATES: ReadonlySet<ExternalDeliveryState> = new Set([
  'recorded',
  'running',
  'waiting',
  'stopping',
])

export function useExternalAgents(service: ExternalAgentsService = createMockExternalAgentsService()) {
  const initialLoading = ref(true)
  const connections = ref<ExternalAgentConnection[]>([])
  const probingDriver = ref<ExternalAgentDriverId | null>(null)
  const sessions = ref<ExternalSessionSummary[]>([])
  const selectedSessionId = ref<string | null>(null)
  const selectedDetail = ref<ExternalSessionDetail | null>(null)
  const detailLoading = ref(false)
  const driverFilter = ref<'all' | ExternalAgentDriverId>('all')
  const searchQuery = ref('')
  const draftText = ref('')
  const sending = ref(false)
  const reconciling = ref(false)
  const listScrollTop = ref(0)
  const showDetailOnNarrow = ref(false)

  // 流式增量缓存：按 sessionId 聚合当前正在生成的助手消息与工具卡。
  const streamingDrafts = ref<Record<string, { messageId: string; text: string; tools: ExternalToolCard[] }>>({})

  const isMock = service.isMock

  const filteredSessions = computed(() => {
    const query = searchQuery.value.trim().toLowerCase()
    return sessions.value.filter(item => {
      if (driverFilter.value !== 'all' && item.driverId !== driverFilter.value) return false
      if (!query) return true
      return (
        item.title.toLowerCase().includes(query)
        || item.workspace.toLowerCase().includes(query)
        || item.lastPreview.toLowerCase().includes(query)
      )
    })
  })

  const activeStreaming = computed(() =>
    selectedSessionId.value ? streamingDrafts.value[selectedSessionId.value] ?? null : null,
  )

  const canSendInSelected = computed(() => {
    const detail = selectedDetail.value
    if (!detail) return false
    if (detail.state === 'unknown') return false
    if (BUSY_STATES.has(detail.state)) return false
    if (sending.value) return false
    return draftText.value.trim().length > 0
  })

  const readyConnections = computed(() =>
    connections.value.filter(item => item.state === 'available'),
  )

  const otherSessionsForHandoff = computed(() => {
    if (!selectedSessionId.value) return []
    return sessions.value.filter(
      item => item.id !== selectedSessionId.value && item.state !== 'unknown' && !BUSY_STATES.has(item.state),
    )
  })

  function upsertSummary(detail: ExternalSessionDetail) {
    const lastMsg = detail.messages[detail.messages.length - 1]
    const summary: ExternalSessionSummary = {
      id: detail.id,
      driverId: detail.driverId,
      nativeSessionId: detail.nativeSessionId,
      title: detail.title,
      workspace: detail.workspace,
      state: detail.state,
      updatedAt: detail.updatedAt,
      messageCount: detail.messages.length,
      hasPendingInteraction: Boolean(detail.pendingInteraction && !detail.pendingInteraction.expired),
      lastPreview: lastMsg ? lastMsg.text.replace(/\s+/g, ' ').slice(0, 80) : '暂无消息',
    }
    const index = sessions.value.findIndex(item => item.id === summary.id)
    if (index >= 0) {
      const next = [...sessions.value]
      next[index] = summary
      sessions.value = next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    } else {
      sessions.value = [summary, ...sessions.value]
    }
  }

  function applyEvent(event: ExternalAgentsEvent) {
    const target = selectedDetail.value?.id === event.sessionId ? selectedDetail.value : null
    if (event.type === 'state.changed' && event.state) {
      if (target) {
        selectedDetail.value = { ...target, state: event.state, updatedAt: new Date().toISOString() }
        upsertSummary(selectedDetail.value)
      }
      return
    }
    if (event.type === 'message.delta' && event.messageId && event.text) {
      const existing = streamingDrafts.value[event.sessionId] ?? {
        messageId: event.messageId,
        text: '',
        tools: [],
      }
      streamingDrafts.value = {
        ...streamingDrafts.value,
        [event.sessionId]: { ...existing, text: existing.text + event.text },
      }
      return
    }
    if (event.type === 'tool.updated' && event.tool) {
      const existing = streamingDrafts.value[event.sessionId] ?? {
        messageId: event.messageId ?? `stream-${event.sessionId}`,
        text: '',
        tools: [],
      }
      const nextTools = [...existing.tools]
      const idx = nextTools.findIndex(t => t.toolId === event.tool!.toolId)
      if (idx >= 0) nextTools[idx] = event.tool
      else nextTools.push(event.tool)
      streamingDrafts.value = {
        ...streamingDrafts.value,
        [event.sessionId]: { ...existing, tools: nextTools },
      }
      return
    }
    if (event.type === 'message.completed' && event.message) {
      if (event.message.role === 'assistant') {
        const nextDrafts = { ...streamingDrafts.value }
        delete nextDrafts[event.sessionId]
        streamingDrafts.value = nextDrafts
      }
      if (target) {
        const exists = target.messages.some(m => m.id === event.message!.id)
        const messages = exists ? target.messages : [...target.messages, event.message]
        selectedDetail.value = {
          ...target,
          messages,
          messageCount: messages.length,
          updatedAt: event.message.createdAt,
        }
        upsertSummary(selectedDetail.value)
      }
      return
    }
    if (event.type === 'interaction.requested' && event.interaction) {
      if (target) {
        selectedDetail.value = {
          ...target,
          state: 'waiting',
          pendingInteraction: event.interaction,
          hasPendingInteraction: true,
        }
        upsertSummary(selectedDetail.value)
      }
      return
    }
    if (event.type === 'interaction.closed') {
      if (target && target.pendingInteraction?.requestId === event.requestId) {
        selectedDetail.value = {
          ...target,
          pendingInteraction: null,
          hasPendingInteraction: false,
        }
        upsertSummary(selectedDetail.value)
      }
      return
    }
    if (event.type === 'run.completed' || event.type === 'run.cancelled' || event.type === 'run.failed' || event.type === 'run.unknown') {
      const nextDrafts = { ...streamingDrafts.value }
      delete nextDrafts[event.sessionId]
      streamingDrafts.value = nextDrafts
      const nextState: ExternalDeliveryState =
        event.type === 'run.completed' ? 'completed'
          : event.type === 'run.cancelled' ? 'cancelled'
            : event.type === 'run.unknown' ? 'unknown'
              : 'failed'
      if (target) {
        selectedDetail.value = {
          ...target,
          state: nextState,
          lastError: event.errorMessage,
          updatedAt: new Date().toISOString(),
        }
        upsertSummary(selectedDetail.value)
      }
    }
  }

  async function loadInitial() {
    initialLoading.value = true
    try {
      const [connList, sessionList] = await Promise.all([
        service.listConnections(),
        service.listSessions(),
      ])
      connections.value = [...connList]
      sessions.value = [...sessionList]
      if (!selectedSessionId.value && sessionList[0]) {
        await selectSession(sessionList[0].id, { openOnNarrow: false })
      }
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      initialLoading.value = false
    }
  }

  async function probe(driverId: ExternalAgentDriverId) {
    if (probingDriver.value) return
    probingDriver.value = driverId
    try {
      const updated = await service.probeConnection(driverId)
      connections.value = connections.value.map(item =>
        item.driverId === driverId ? updated : item,
      )
      showAppSuccess(`${updated.displayName} 已完成重新检测`)
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      probingDriver.value = null
    }
  }

  async function selectSession(sessionId: string, options: { openOnNarrow?: boolean } = {}) {
    selectedSessionId.value = sessionId
    if (options.openOnNarrow !== false) showDetailOnNarrow.value = true
    detailLoading.value = true
    try {
      const detail = await service.getSession(sessionId)
      if (selectedSessionId.value === sessionId) selectedDetail.value = detail
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      if (selectedSessionId.value === sessionId) detailLoading.value = false
    }
  }

  function backToListOnNarrow() {
    showDetailOnNarrow.value = false
  }

  async function createSession(input: CreateExternalSessionInput) {
    try {
      const created = await service.createSession(input)
      upsertSummary(created)
      selectedSessionId.value = created.id
      selectedDetail.value = created
      showDetailOnNarrow.value = true
      if (input.initialPrompt?.trim()) {
        draftText.value = input.initialPrompt.trim()
        await sendCurrentMessage()
      }
      return created
    } catch (error) {
      showAppError(errorMessage(error))
      return null
    }
  }

  async function sendCurrentMessage() {
    const detail = selectedDetail.value
    const text = draftText.value.trim()
    if (!detail || !text || !canSendInSelected.value) return
    sending.value = true
    draftText.value = ''
    try {
      await service.sendMessage(detail.id, text, applyEvent)
    } catch (error) {
      draftText.value = text
      showAppError(errorMessage(error))
    } finally {
      sending.value = false
    }
  }

  async function respondInteraction(payload: { optionId?: string; answer?: string }) {
    const detail = selectedDetail.value
    if (!detail || !detail.pendingInteraction) return
    const requestId = detail.pendingInteraction.requestId
    try {
      await service.respondInteraction(detail.id, requestId, payload, applyEvent)
    } catch (error) {
      showAppError(errorMessage(error))
    }
  }

  async function cancelCurrentTurn() {
    const detail = selectedDetail.value
    if (!detail) return
    try {
      const updated = await service.cancelTurn(detail.id)
      selectedDetail.value = updated
      upsertSummary(updated)
    } catch (error) {
      showAppError(errorMessage(error))
    }
  }

  async function reconcileCurrentSession() {
    const detail = selectedDetail.value
    if (!detail || reconciling.value) return
    reconciling.value = true
    try {
      const updated = await service.reconcileSession(detail.id)
      selectedDetail.value = updated
      upsertSummary(updated)
      showAppSuccess('已完成原生会话状态核对')
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      reconciling.value = false
    }
  }

  async function handoffMessage(message: ExternalMessage, targetSessionId: string, excerpt: string) {
    const source = selectedDetail.value
    if (!source || !excerpt.trim()) return false
    try {
      await selectSession(targetSessionId, { openOnNarrow: true })
      await service.handoffExcerpt(
        { sourceSessionId: source.id, targetSessionId, excerpt: excerpt.trim() },
        applyEvent,
      )
      showAppSuccess(`已将 ${message.role === 'assistant' ? '回复摘录' : '消息摘录'} 转交至目标会话`)
      return true
    } catch (error) {
      showAppError(errorMessage(error))
      return false
    }
  }

  async function unlinkCurrentSession() {
    const detail = selectedDetail.value
    if (!detail) return
    if (BUSY_STATES.has(detail.state)) {
      showAppError('当前会话有在途任务，请先停止或核对后再解除关联')
      return
    }
    const accepted = await confirmDialog({
      title: '解除关联会话',
      message: `仅移除咕咕侧对「${detail.title}」的关联记录，不会删除 ${detail.driverId === 'codex' ? 'Codex' : 'Antigravity'} 原生历史。是否继续？`,
      confirmText: '解除关联',
      cancelText: '取消',
      tone: 'danger',
    })
    if (!accepted) return
    try {
      await service.unlinkSession(detail.id)
      sessions.value = sessions.value.filter(item => item.id !== detail.id)
      selectedSessionId.value = sessions.value[0]?.id ?? null
      selectedDetail.value = null
      showDetailOnNarrow.value = false
      if (selectedSessionId.value) await selectSession(selectedSessionId.value, { openOnNarrow: false })
      showAppSuccess('已解除会话关联')
    } catch (error) {
      showAppError(errorMessage(error))
    }
  }

  return {
    isMock,
    initialLoading,
    connections,
    probingDriver,
    sessions,
    filteredSessions,
    selectedSessionId,
    selectedDetail,
    detailLoading,
    driverFilter,
    searchQuery,
    draftText,
    sending,
    reconciling,
    listScrollTop,
    showDetailOnNarrow,
    activeStreaming,
    canSendInSelected,
    readyConnections,
    otherSessionsForHandoff,
    loadInitial,
    probe,
    selectSession,
    backToListOnNarrow,
    createSession,
    sendCurrentMessage,
    respondInteraction,
    cancelCurrentTurn,
    reconcileCurrentSession,
    handoffMessage,
    unlinkCurrentSession,
  }
}
