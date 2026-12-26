import { computed, ref } from 'vue'
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import { errorMessage, showAppError, showAppSuccess } from '@/composables/core/useAppToast'
import { createMockExternalAgentsService } from '../mockService'
import {
  cancelRealGuguSession,
  createGuguConnection,
  createRealGuguSession,
  deleteRealGuguSession,
  getRealGuguSession,
  isGuguSessionId,
  listRealGuguSessions,
  sendRealGuguMessage,
} from '../guguService'
import type {
  CreateExternalSessionInput,
  ExternalAgentConnection,
  ExternalAgentDriverId,
  ExternalAgentsEvent,
  ExternalAgentsService,
  ExternalAttachment,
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
  const pendingAttachments = ref<ExternalAttachment[]>([])
  const sending = ref(false)
  const reconciling = ref(false)
  const listScrollTop = ref(0)
  const showDetailOnNarrow = ref(false)

  // 流式增量缓存：按 sessionId 聚合当前正在生成的助手消息与工具卡。
  const streamingDrafts = ref<Record<string, { messageId: string; text: string; tools: ExternalToolCard[] }>>({})

  const isMock = service.isMock

  const selectedConnection = computed(() => {
    const detail = selectedDetail.value
    if (!detail) return null
    return connections.value.find(item => item.driverId === detail.driverId) ?? null
  })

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
    return draftText.value.trim().length > 0 || pendingAttachments.value.length > 0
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
      const [mockConns, mockSessions] = await Promise.all([
        service.listConnections(),
        service.listSessions(),
      ])
      let guguSessions: ExternalSessionSummary[] = []
      let guguConn = createGuguConnection('available')
      try {
        guguSessions = await listRealGuguSessions()
      } catch {
        guguConn = createGuguConnection('error')
      }
      connections.value = [guguConn, ...mockConns]
      sessions.value = [...guguSessions, ...mockSessions]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      if (!selectedSessionId.value && sessions.value[0]) {
        await selectSession(sessions.value[0].id, { openOnNarrow: false })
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
      if (driverId === 'gugu') {
        const guguSessions = await listRealGuguSessions()
        connections.value = connections.value.map(item =>
          item.driverId === 'gugu' ? createGuguConnection('available') : item,
        )
        sessions.value = [...guguSessions, ...sessions.value.filter(item => item.driverId !== 'gugu')]
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        showAppSuccess('已刷新内置咕咕会话列表')
        return
      }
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
      const detail = isGuguSessionId(sessionId)
        ? await getRealGuguSession(sessionId)
        : await service.getSession(sessionId)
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
      const created = input.driverId === 'gugu'
        ? await createRealGuguSession(input.title)
        : await service.createSession(input)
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

  function addFiles(files: readonly File[]) {
    const next: ExternalAttachment[] = files.map((file, index) => ({
      id: `att-${Date.now()}-${index}`,
      name: file.name,
      kind: file.type.startsWith('image/') ? 'image' : file.type.startsWith('audio/') ? 'audio' : 'file',
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
    }))
    pendingAttachments.value = [...pendingAttachments.value, ...next]
  }

  function addMockVoice(durationSecs: number) {
    pendingAttachments.value = [
      ...pendingAttachments.value,
      {
        id: `voice-${Date.now()}`,
        name: `语音消息 ${durationSecs}s`,
        kind: 'audio',
        mimeType: 'audio/webm',
        sizeBytes: Math.max(2048, durationSecs * 4096),
        durationSecs,
      },
    ]
  }

  function removeAttachment(attachmentId: string) {
    const target = pendingAttachments.value.find(item => item.id === attachmentId)
    if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
    pendingAttachments.value = pendingAttachments.value.filter(item => item.id !== attachmentId)
  }

  async function selectModel(modelId: string) {
    const detail = selectedDetail.value
    if (!detail || detail.selectedModelId === modelId) return
    try {
      const updated = await service.setSessionModel(detail.id, modelId)
      selectedDetail.value = updated
      showAppSuccess('已切换当前会话模型')
    } catch (error) {
      showAppError(errorMessage(error))
    }
  }

  async function sendCurrentMessage() {
    const detail = selectedDetail.value
    const text = draftText.value.trim()
    const attachments = pendingAttachments.value
    if (!detail || (!text && !attachments.length) || !canSendInSelected.value) return
    sending.value = true
    draftText.value = ''
    pendingAttachments.value = []
    try {
      if (isGuguSessionId(detail.id)) {
        await sendRealGuguMessage(detail.id, text, applyEvent)
      } else {
        await service.sendMessage(
          detail.id,
          text || (attachments.length === 1 && attachments[0]?.kind === 'audio' ? '[语音消息]' : '[附件消息]'),
          applyEvent,
          attachments,
        )
      }
    } catch (error) {
      draftText.value = text
      pendingAttachments.value = attachments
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
      if (isGuguSessionId(detail.id)) {
        await cancelRealGuguSession(detail.id)
        selectedDetail.value = { ...detail, state: 'cancelled', updatedAt: new Date().toISOString() }
        upsertSummary(selectedDetail.value)
        return
      }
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

  async function unlinkSession(sessionId?: string) {
    const targetId = sessionId ?? selectedDetail.value?.id
    if (!targetId) return
    const summary = sessions.value.find(item => item.id === targetId)
    const detail = selectedDetail.value?.id === targetId ? selectedDetail.value : null
    const state = detail?.state ?? summary?.state
    const title = detail?.title ?? summary?.title ?? '该会话'
    const driverId = detail?.driverId ?? summary?.driverId ?? 'codex'
    const isGugu = driverId === 'gugu'
    if (!state) return
    if (BUSY_STATES.has(state)) {
      showAppError(isGugu ? '当前会话正在回复，请先停止后再删除' : '当前会话有在途任务，请先停止或核对后再解除关联')
      return
    }
    const accepted = await confirmDialog({
      title: isGugu ? '删除咕咕会话' : '解除关联会话',
      message: isGugu
        ? `确定删除内置咕咕会话「${title}」吗？此操作将移除该会话记录。`
        : `仅移除咕咕侧对「${title}」的关联记录，不会删除 ${driverId === 'codex' ? 'Codex' : 'Antigravity'} 原生历史。是否继续？`,
      confirmText: isGugu ? '删除' : '解除关联',
      cancelText: '取消',
      tone: 'danger',
    })
    if (!accepted) return
    try {
      if (isGugu) await deleteRealGuguSession(targetId)
      else await service.unlinkSession(targetId)
      sessions.value = sessions.value.filter(item => item.id !== targetId)
      if (selectedSessionId.value === targetId) {
        selectedSessionId.value = sessions.value[0]?.id ?? null
        selectedDetail.value = null
        showDetailOnNarrow.value = false
        if (selectedSessionId.value) await selectSession(selectedSessionId.value, { openOnNarrow: false })
      }
      showAppSuccess(isGugu ? '已删除咕咕会话' : '已解除会话关联')
    } catch (error) {
      showAppError(errorMessage(error))
    }
  }

  function unlinkCurrentSession() {
    return unlinkSession()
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
    selectedConnection,
    detailLoading,
    driverFilter,
    searchQuery,
    draftText,
    pendingAttachments,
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
    addFiles,
    addMockVoice,
    removeAttachment,
    selectModel,
    sendCurrentMessage,
    respondInteraction,
    cancelCurrentTurn,
    reconcileCurrentSession,
    handoffMessage,
    unlinkSession,
    unlinkCurrentSession,
  }
}
