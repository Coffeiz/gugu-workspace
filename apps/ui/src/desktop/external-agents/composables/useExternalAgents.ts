import { supportsApprovalMode, type ApprovalMode } from '@gugu/external-agents/contracts'
import { confirmAutomaticApproval } from '../utils/approval'
import { displayTurn, isExternalRunActive, nativeDrivers, nativeProviders } from '@gugu/external-agents/contracts'
import { useExternalDrafts } from './useExternalDrafts'
import { label, local } from '../utils/locale'
import { useSessionSnapshots } from '@/components/common/chat/sessions/useSessionSnapshots'
import { useOptimisticSessionDelete } from '@/components/common/chat/sessions/useOptimisticSessionDelete'
import { getAccountBoundaryEpoch } from '@/utils/accountBoundary'
import { useSessionListRefresh, type SidebarPhase } from '@/components/common/chat/sessions/sessionLifecycle'
import { useWebSessionBadges } from '@/components/common/chat/sessions/useWebSessionBadges'
import type { ChatSession, ChatSessionBadge } from '@/components/common/chat/chatTypes'
import { subscribeDesktopAgentRunChanges } from '../../shell/agent-session-transport'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import { errorMessage, showAppError, showAppSuccess } from '@/composables/core/useAppToast'
import { playGuguSfx } from '@/services/sfx'
import { createChatReplySound } from '@/utils/chatReplySound'
import { driverLabel } from '../utils/labels'
import { createExternalClient } from '../client'
import {
  formatGuguSessionId, guguListState,
  renameRealGuguSession,
  createGuguConnection,
  createRealGuguSession,
  selectGuguModel,
  deleteRealGuguSession,
  isGuguSessionId,
  listRealGuguSessions,
} from '../guguService'
import type {
  QueueChange,
  CreateExternalSessionInput,
  MediaContent,
  NativeDriver,
  ExternalAgentConnection,
  ExternalAgentDriverId,
  ExternalSessionDetail,
  ExternalSessionSummary,
} from '../types'

export function useExternalAgents(service = createExternalClient(), settingsOnly = false, pageActive = ref(true)) {
  const initialLoading = ref(true)
  const refreshing = ref(false)
  const connections = ref<ExternalAgentConnection[]>([])
  const sessions = ref<ExternalSessionSummary[]>([])
  const selectedSessionId = ref<string | null>(null)
  const selectedDetail = ref<ExternalSessionDetail | null>(null)
  const detailFromCache = ref(false)
  const detailLoading = ref(false)
  const driverFilter = ref<'all' | ExternalAgentDriverId>('all')
  const searchQuery = ref('')
  const drafts = useExternalDrafts(selectedSessionId)
  const { draftText, clearDraft, lastDraftSession } = drafts
  const sending = ref(false)
  const reconciling = ref(false)
  const listScrollTop = ref(0)
  const showDetailOnNarrow = ref(false)

  const pending = ref<ExternalSessionDetail | null>(null)
  const creating = ref(false)
  const opening = computed(() => !!pending.value && pending.value.id === selectedSessionId.value)
  const selectedConnection = computed(() => {
    const detail = selectedDetail.value
    if (!detail) return null
    return connections.value.find((item) => item.driverId === detail.driverId) ?? null
  })

  const settledDraftTimes = ref<Record<string, string>>({})
  function syncSettledDraftTimes() {
    const next: Record<string, string> = {}
    for (const [id, time] of Object.entries(drafts.draftTimes.value)) {
      if (time) next[id] = time
    }
    settledDraftTimes.value = next
  }
  // 仅在切换/退出会话时同步草稿排位；输入或删空过程中都不触发跳动。
  watch(selectedSessionId, syncSettledDraftTimes, { immediate: true })
  function sessionSortKey(item: ExternalSessionSummary) {
    const draftTime = settledDraftTimes.value[item.id] ?? ''
    return draftTime && draftTime > item.updatedAt ? draftTime : item.updatedAt
  }
  function sortSessions(rows: ExternalSessionSummary[]) {
    return rows.sort((a, b) => sessionSortKey(b).localeCompare(sessionSortKey(a)))
  }

  const filteredSessions = computed(() => {
    const query = searchQuery.value.trim().toLowerCase()
    const rows = pending.value && creating.value
      ? [pending.value, ...sessions.value.filter(s => s.id !== pending.value?.id)]
      : [...sessions.value]
    return sortSessions(rows).filter((item) => {
      if (driverFilter.value !== 'all' && item.driverId !== driverFilter.value) return false
      if (!query) return true
      return (
        item.title.toLowerCase().includes(query) ||
        item.workspace.toLowerCase().includes(query) ||
        item.lastPreview.toLowerCase().includes(query)
      )
    })
  })

  const selectedGuguId = computed<number | null>(() => {
    const id = selectedSessionId.value
    if (!id || !isGuguSessionId(id)) return null
    const value = Number(id.slice('gugu:'.length))
    return Number.isSafeInteger(value) && value > 0 ? value : null
  })
  // 内置咕咕会话复用 GuguChat 的未读判定与已读基线（桌面端不持久化，按会话最新助手版本比较）。
  const guguChatSessions = computed<ChatSession[]>(() => sessions.value
    .filter((item): item is ExternalSessionSummary & { sessionNumber: number } =>
      item.driverId === 'gugu' && typeof item.sessionNumber === 'number')
    .map(item => ({
      id: item.sessionNumber,
      title: item.title,
      source: item.guguSource,
      updatedAt: item.updatedAt,
      lastAssistantId: item.lastAssistantId,
      executionPhase: item.state === 'waiting' ? 'waiting_confirmation'
        : item.state === 'running' || item.state === 'stopping' ? item.state : 'idle',
    })))
  const guguBadges = useWebSessionBadges({
    sessions: guguChatSessions,
    sessionId: selectedGuguId,
    visible: pageActive,
    accountId: computed(() => settingsOnly ? null : 'desktop-local'),
    persist: false,
  })
  const externalUnread = ref(new Set<string>())
  const sessionBadges = computed<Record<string, ChatSessionBadge>>(() => {
    const result: Record<string, ChatSessionBadge> = {}
    for (const session of guguChatSessions.value) {
      if (guguBadges.value[session.id] === 'unread') result[formatGuguSessionId(session.id)] = 'unread'
    }
    for (const id of externalUnread.value) {
      result[id] = 'unread'
    }
    return result
  })
  function clearExternalUnread(id: string | null) {
    if (!id || !externalUnread.value.has(id)) return
    const next = new Set(externalUnread.value)
    next.delete(id)
    externalUnread.value = next
  }
  watch([selectedSessionId, pageActive], ([id, active]) => {
    if (active && document.visibilityState !== 'hidden') clearExternalUnread(id)
  })

  const switchingIds = ref(new Set<string>())
  const switchingWorkspace = computed(() => switchingIds.value.has(selectedSessionId.value ?? ''))
  const canConfigureSelected = computed(() => {
    const detail = selectedDetail.value
    if (!detail || opening.value || !['available', 'unchecked'].includes(selectedConnection.value?.state ?? '')) return false
    if (detail.state === 'unknown') return false
    if (sending.value || switchingWorkspace.value) return false
    return true
  })

  const canSendInSelected = computed(() => canConfigureSelected.value && !!selectedDetail.value && selectedDetail.value.state !== 'stopping')

  function upsertSummary(detail: ExternalSessionDetail) {
    if (optimisticDelete.isHidden(detail.id)) return
    const lastMsg = detail.messages[detail.messages.length - 1]
    const summary: ExternalSessionSummary = {
      id: detail.id,
      sessionNumber: detail.sessionNumber,
      draftSession: detail.draftSession,
      driverId: detail.driverId,
      nativeSessionId: detail.nativeSessionId,
      title: detail.title,
      workspace: detail.workspace,
      state: detail.state,
      updatedAt: detail.updatedAt,
      messageCount: detail.messages.length,
      hasPendingInteraction: Boolean(detail.pendingInteraction && !detail.pendingInteraction.expired),
      lastPreview: lastMsg ? lastMsg.text.replace(/\s+/g, ' ').slice(0, 80) : label('暂无消息'),
    }
    const index = sessions.value.findIndex((item) => item.id === summary.id)
    if (index >= 0) {
      const next = [...sessions.value]
      next[index] = summary
      sessions.value = next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    } else {
      sessions.value = [summary, ...sessions.value]
    }
  }

  const detailSnapshots = useSessionSnapshots<string, ExternalSessionDetail>(24)
  let disposed = false
  const optimisticDelete = useOptimisticSessionDelete(sessions, {
    isDisposed: () => disposed,
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const dirty = new Set<string>()
  function update(detail: ExternalSessionDetail) {
    if (disposed) return
    if (detail.id && !detail.draftSession && !isGuguSessionId(detail.id)) detailSnapshots.set(detail.id, detail)
    upsertSummary(detail)
    if (selectedSessionId.value === detail.id) {
      selectedDetail.value = detail
      detailFromCache.value = false
    }
  }

  function clearMissingSelection() {
    const id = selectedSessionId.value
    if (!id || isGuguSessionId(id) || pending.value?.id === id || sessions.value.some(s => s.id === id)) return
    detailSnapshots.delete(id)
    selectedSessionId.value = null
    selectedDetail.value = null
    detailFromCache.value = false
    detailLoading.value = false
    showDetailOnNarrow.value = false
  }

  function syncCatalog(driverId: ExternalAgentDriverId, force = false) {
    if (disposed || !service.subscribe || driverId === 'gugu') return
    // 原生客户端暂不可用时保留本地列表，连接卡片负责显示登录状态。
    void service.syncCatalog(driverId, force).catch(() => {})
  }
  const usageReads = new Map<NativeDriver, number>()
  const usageTimers = new Map<NativeDriver, ReturnType<typeof setTimeout>>()
  function clearUsageTimer(id: NativeDriver) {
    clearTimeout(usageTimers.get(id))
    usageTimers.delete(id)
  }
  async function refreshUsage(id: NativeDriver, force = false) {
    const connection = connections.value.find(c => c.driverId === id)
    if (disposed || !pageActive.value || document.hidden || !nativeProviders[id].usageInterval || connection?.state !== 'available') return
    clearUsageTimer(id)
    const revision = (usageReads.get(id) ?? 0) + 1
    usageReads.set(id, revision)
    const current = () => !disposed && usageReads.get(id) === revision && connections.value.includes(connection)
    let delay = 30_000
    try {
      const state = await service.usage(id, force)
      if (!current()) return
      connection.usageState = state
      // 查询完成时主进程主动通知。仅在通知丢失时补查状态。
      if (state && !state.refreshing && Number.isFinite(state.nextAt)) delay = Math.max(1, state.nextAt - Date.now())
    } catch {
      if (!current()) return
      connection.usageState = {
        expired: false, ...connection.usageState,
        failed: true, refreshing: false, nextAt: Date.now() + delay,
      }
    }
    if (pageActive.value && !document.hidden) usageTimers.set(id, setTimeout(() => void refreshUsage(id), delay))
  }

  const recoveryEpoch = ref(0)
  function foreground() {
    recoveryEpoch.value++
    if (!pageActive.value || document.hidden) {
      nativeDrivers.forEach(clearUsageTimer)
      return
    }
    clearExternalUnread(selectedSessionId.value)
    if (!settingsOnly) scheduleGuguRefresh()
    for (const id of nativeDrivers) void refreshUsage(id)
  }
  // 保留会话订阅接收后台更新，离开页面后暂停额度轮询和异常会话核对。
  watch(pageActive, active => {
    recoveryEpoch.value++
    if (!active) {
      nativeDrivers.forEach(clearUsageTimer)
      return
    }
    for (const id of nativeDrivers) void refreshUsage(id)
    if (listFailed) void refreshAll(false)
  })
  window.addEventListener('focus', foreground)
  document.addEventListener('visibilitychange', foreground)

  const loggingIn = ref<ExternalAgentDriverId | null>(null)
  const probing = new Set<ExternalAgentDriverId>()
  // 复用共享层的声音与系统通知（不向系统通知传正文），所有外部智能体驱动统一走此处。
  const notifyExternalReply = createChatReplySound(() => playGuguSfx('message'), {
    view: () => {
      if (!pageActive.value || !selectedSessionId.value) return null
      const row = sessions.value.find(item => item.id === selectedSessionId.value)
      return row && row.driverId !== 'gugu' ? { platform: row.driverId, id: row.id, standalone: true } : null
    },
  })
  const previousStates = new Map<string, Pick<ExternalSessionSummary, 'state' | 'deliveryId' | 'interactionId'>>()
  function syncExternalStates(rows: ExternalSessionSummary[], notify: boolean) {
    const nextIds = new Set<string>()
    for (const row of rows) {
      if (row.driverId === 'gugu') continue
      nextIds.add(row.id)
      const prev = previousStates.get(row.id)
      previousStates.set(row.id, { state: row.state, deliveryId: row.deliveryId, interactionId: row.interactionId })
      if (!notify || prev === undefined) continue
      const finished = isExternalRunActive(prev.state) && row.state === 'completed'
      const needsInput = row.state === 'waiting' && (prev.state !== 'waiting' || prev.interactionId !== row.interactionId)
      if (!finished && !needsInput) continue
      const agent = driverLabel(row.driverId)
      const locale = document.documentElement.lang || 'zh-CN'
      const title = needsInput
        ? (locale.startsWith('en') ? `${agent} is waiting for your confirmation` : locale.startsWith('ja') ? `${agent} が確認を待っています` : `${agent} 等待你确认`)
        : (locale.startsWith('en') ? `${agent} has a new reply` : locale.startsWith('ja') ? `${agent} から新しい返信があります` : `${agent} 有新回复`)
      const visible = pageActive.value && selectedSessionId.value === row.id
      if (finished && (!visible || document.hidden || !document.hasFocus())) {
        const next = new Set(externalUnread.value)
        next.add(row.id)
        externalUnread.value = next
      }
      if (!row.deliveryId || row.draftSession || (finished && prev.deliveryId !== row.deliveryId)
        || (needsInput && !row.interactionId)) continue
      notifyExternalReply(row.deliveryId, {
        platform: row.driverId, interactionId: needsInput ? row.interactionId : undefined,
        id: row.id,
        locale,
        title,
        open: () => { void selectSession(row.id) },
      })
    }
    for (const id of previousStates.keys()) {
      if (!nextIds.has(id)) previousStates.delete(id)
    }
    if (externalUnread.value.size) {
      const next = new Set([...externalUnread.value].filter(id => nextIds.has(id)))
      if (next.size !== externalUnread.value.size) externalUnread.value = next
    }
  }
  // 主进程维护唯一的执行状态。增量通知合并读取，离开页面不会中断任务。
  // 全量刷新和增量通知共用版本，迟到的旧快照不能覆盖已展示的新会话。
  let nativeRequest = 0
  let appliedNativeRequest = 0
  const unsubscribe = service.subscribe?.((id) => {
    const idle = nativeDrivers.find(key => id === 'idle:' + key)
    if (idle) {
      clearUsageTimer(idle)
      return void loadCached(idle)
    }
    const usage = nativeDrivers.find(key => id === 'usage:' + key)
    if (usage) return void refreshUsage(usage)
    const driver = nativeDrivers.find(key => id === 'connection:' + key)
    if (driver) {
      if (!settingsOnly && !probing.has(driver)) void probe(driver, false)
      return
    }
    if (settingsOnly) return
    dirty.add(id)
    if (timer) return
    timer = setTimeout(async () => {
      timer = undefined
      const current = selectedSessionId.value
      const read = current && dirty.has(current)
      dirty.clear()
      try {
        const request = ++nativeRequest
        const rows = await service.list()
        if (disposed) return
        if (request > appliedNativeRequest) {
          appliedNativeRequest = request
          syncExternalStates(rows, true)
          sessions.value = [
            ...sessions.value.filter((s) => s.driverId === 'gugu'),
            ...optimisticDelete.filterVisible(rows),
          ].sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt),
          )
          clearMissingSelection()
        }
        if (read && current && rows.some((s) => s.id === current))
          update(await service.detail({ action: 'read', id: current }))
      } catch (e) {
        if (!disposed) showAppError(errorMessage(e))
      }
    }, 60)
  })
  // 内置会话的 Run 变化不会走外部驱动事件。合并通知，只刷新内置列表，不重新探测 CLI。
  let guguRevision = 0
  const scheduleGuguRefresh = useSessionListRefresh(async () => {
    const revision = ++guguRevision
    try {
      const rows = await listRealGuguSessions()
      if (disposed || revision !== guguRevision) return
      sessions.value = [
        ...optimisticDelete.filterVisible(rows),
        ...sessions.value.filter(item => item.driverId !== 'gugu'),
      ]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    } catch (error) {
      if (!disposed && revision === guguRevision) showAppError(errorMessage(error))
    }
  })
  const unsubscribeGugu = settingsOnly ? undefined : subscribeDesktopAgentRunChanges(scheduleGuguRefresh)
  function syncGuguPhase(id: number, phase: SidebarPhase) {
    if (disposed || settingsOnly) return
    // 内嵌聊天已按 runId 排除迟到的事件，先同步标题动画，再读取持久状态。
    guguRevision++
    const row = sessions.value.find(item => item.id === formatGuguSessionId(id))
    if (row) {
      row.state = guguListState(phase)
      row.hasPendingInteraction = row.state === 'waiting'
    }
    scheduleGuguRefresh()
  }
  onScopeDispose(() => {
    unsubscribeGugu?.()
    disposed = true
    window.removeEventListener('focus', foreground)
    document.removeEventListener('visibilitychange', foreground)
    nativeDrivers.forEach(clearUsageTimer)
    clearTimeout(timer)
    notifyExternalReply.dispose()
    previousStates.clear()
    externalUnread.value = new Set()
    unsubscribe?.()
  })

  const locating = ref(false)
  async function locate(driverId: ExternalAgentDriverId) {
    if (driverId === 'gugu' || locating.value || probing.has(driverId) || disposed) return
    locating.value = true
    try {
      if (await service.locate(driverId) && !disposed) await probe(driverId)
    } catch {
      if (!disposed) showAppError(local('无法使用所选程序，请检查客户端和安装位置。', 'Check the selected application and installation location.', 'アプリとインストール先を確認してください。'))
    } finally { locating.value = false }
  }

  async function probe(driverId: ExternalAgentDriverId, force = true, login = false, refresh = false) {
    if (driverId === 'gugu' || !service.subscribe) return
    if (disposed || probing.has(driverId)) return
    probing.add(driverId)
    try {
      if (login) loggingIn.value = driverId
      const updated = await (login ? service.probe(driverId, true, true) : service.probe(driverId, force))
      if (disposed) return
      if (!settingsOnly && updated.state === 'available')
        syncCatalog(driverId, refresh || force || connections.value.some(c => c.driverId === driverId && c.state !== 'available'))
      connections.value = [...connections.value.filter((c) => c.driverId !== driverId), updated]
      clearUsageTimer(driverId)
      void refreshUsage(driverId, refresh)
      const current = selectedDetail.value
      if (updated.state === 'available' && current?.driverId === driverId && !opening.value)
        update(await service.detail({ action: current.lastError ? 'reconcile' : 'read', id: current.id }))
    } catch (e) {
      showAppError(errorMessage(e))
    }
    finally {
      probing.delete(driverId)
      if (login) loggingIn.value = null
    }
  }

  let pendingSessionNumber: number | undefined
  function openSessionNumber(number: number) {
    if (initialLoading.value) {
      pendingSessionNumber = number
      return
    }
    const target = sessions.value.find(item => item.sessionNumber === number || item.id === `gugu:${number}`)
    if (!target) {
      showAppError(local('会话不存在或无法访问', 'Session unavailable', '会話にアクセスできません'))
      return
    }
    if (!filteredSessions.value.includes(target)) {
      searchQuery.value = ''
      if (driverFilter.value !== 'all') driverFilter.value = target.driverId
    }
    void selectSession(target.id)
  }

  async function loadCached(id: NativeDriver) {
    const previous = connections.value.find(item => item.driverId === id)
    if (previous) return
    try {
      const snapshot = await service.cached(id)
      if (disposed || connections.value.some(item => item.driverId === id)) return
      if (snapshot.state === 'not_installed') return
      if (snapshot.state === 'unchecked' && !sessions.value.some(item => item.driverId === id)) return
      connections.value = [...connections.value, snapshot]
      if (snapshot.state === 'available') void refreshUsage(id)
    } catch (error) { if (!disposed) showAppError(errorMessage(error)) }
  }

  let listFailed = false
  async function refreshAll(force = true) {
    if (refreshing.value) return
    refreshing.value = true
    try {
      const connectionsReady = Promise.all(nativeDrivers.map(id => {
        const available = connections.value.some(c => c.driverId === id && c.state === 'available')
        return probe(id, force && !available, false, force)
      }))
      const revision = ++guguRevision
      const request = ++nativeRequest
      const [gugu, native] = await Promise.allSettled([listRealGuguSessions(), service.list()])
      if (disposed) return
      listFailed = gugu.status === 'rejected' || native.status === 'rejected'
      connections.value = [
        createGuguConnection(gugu.status === 'fulfilled' ? 'available' : 'error'),
        ...connections.value.filter((c) => c.driverId !== 'gugu'),
      ]
      const applyNative = native.status === 'fulfilled' && request > appliedNativeRequest
      if (applyNative) {
        appliedNativeRequest = request
        syncExternalStates(native.value, false)
      }
      sessions.value = [
        ...(revision === guguRevision && gugu.status === 'fulfilled' ? gugu.value : sessions.value.filter(item => item.driverId === 'gugu')),
        ...(applyNative ? native.value : sessions.value.filter(item => item.driverId !== 'gugu')),
      ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      if (native.status === 'rejected') showAppError(errorMessage(native.reason))
      if (!force) void Promise.all(nativeDrivers.map(id => loadCached(id)))
      initialLoading.value = false
      clearMissingSelection()
      if (pendingSessionNumber !== undefined) {
        openSessionNumber(pendingSessionNumber)
        pendingSessionNumber = undefined
      } else if (!selectedSessionId.value && sessions.value[0]) {
        const restored = sessions.value.find(item => item.id === lastDraftSession())
        void selectSession(restored?.id ?? sessions.value[0].id, { openOnNarrow: false })
      }
      await connectionsReady
    } finally {
      refreshing.value = false
      initialLoading.value = false
    }
  }

  async function selectSession(sessionId: string, options: { openOnNarrow?: boolean } = {}) {
    const target = sessions.value.find(s => s.id === sessionId)
    if (target && target.driverId !== 'gugu') {
      if (connections.value.find(item => item.driverId === target.driverId)?.state !== 'available')
        void probe(target.driverId, false)
      else if (!refreshing.value) syncCatalog(target.driverId)
    }
    if (selectedDetail.value?.id === sessionId) {
      if (options.openOnNarrow !== false) showDetailOnNarrow.value = true
      return
    }
    const epoch = getAccountBoundaryEpoch()
    const cachedSnapshot = detailSnapshots.get(sessionId)
    selectedSessionId.value = sessionId
    if (options.openOnNarrow !== false) showDetailOnNarrow.value = true
    if (pending.value?.id === sessionId) {
      selectedDetail.value = pending.value
      detailFromCache.value = false
      detailLoading.value = false
      return
    }
    // 内置会话由嵌入的 GuguChat 独占历史、交互和续流。外层仅选择列表项。
    if (isGuguSessionId(sessionId)) {
      selectedDetail.value = null
      detailFromCache.value = false
      detailLoading.value = false
      return
    }
    // 命中内存快照时立即渲染，后台静默拉取最新历史并无感更新。
    if (cachedSnapshot) {
      selectedDetail.value = cachedSnapshot
      detailFromCache.value = true
      detailLoading.value = false
    } else {
      selectedDetail.value = null
      detailFromCache.value = false
      detailLoading.value = true
    }
    try {
      const detail = await service.detail({ action: 'read', id: sessionId })
      // 读取原生历史时可能已自动核对投递。只更新仍在列表中的会话，避免迟到的读取复活已删除项。
      if (disposed || epoch !== getAccountBoundaryEpoch()) return
      if (!target) {
        if (selectedSessionId.value === sessionId) {
          selectedDetail.value = detail
          detailFromCache.value = false
        }
      } else if (sessions.value.some(item => item.id === sessionId)) {
        update(detail)
      }
    } catch (error) {
      if (!disposed && epoch === getAccountBoundaryEpoch() && !cachedSnapshot) showAppError(errorMessage(error))
    } finally {
      if (epoch === getAccountBoundaryEpoch() && selectedSessionId.value === sessionId) detailLoading.value = false
    }
  }

  function backToListOnNarrow() {
    showDetailOnNarrow.value = false
  }

  async function setInitialModel(detail: ExternalSessionDetail, model: string) {
    if (detail.driverId === 'gugu') {
      await selectGuguModel(detail.id, model)
      return { ...detail, selectedModelId: model }
    }
    return service.detail({ action: 'model', id: detail.id, model })
  }

  function rememberApproval(driver: ExternalAgentConnection['driverId'], mode: ApprovalMode) {
    connections.value = connections.value.map(c => c.driverId === driver ? { ...c, lastApproval: mode } : c)
  }

  async function createSession(input: CreateExternalSessionInput, retry = false, model?: string) {
    if (creating.value) return null
    creating.value = true
    const native = input.driverId !== 'gugu'
    const id = retry && pending.value ? pending.value.id : crypto.randomUUID()
    try {
      if (native) {
        if (connections.value.find(item => item.driverId === input.driverId)?.state === 'unchecked')
          await probe(input.driverId, false)
        if (!retry) {
          searchQuery.value = ''
          if (driverFilter.value !== 'all') driverFilter.value = input.driverId
        }
        pending.value = {
          id, selectedModelId: model, driverId: input.driverId, directoryId: input.workspace, workspace: input.workspace,
          title: local('正在创建会话…', 'Creating session…', '会話を作成中…'),
          approval: input.approval ?? 'confirm', state: 'idle', messages: [], pendingInteraction: null,
          lastPreview: '', messageCount: 0, hasPendingInteraction: false, updatedAt: new Date().toISOString(),
        }
        selectedSessionId.value = id
        selectedDetail.value = pending.value
        showDetailOnNarrow.value = true
        detailLoading.value = false
      }
      let created = native
        ? await service.detail({action: 'create', id, input})
        : await createRealGuguSession(input.title, input.approval ? (input.approval === 'confirm' ? 'confirm' : 'auto') : undefined)
      if (disposed) return null
      if (native && input.approval) rememberApproval(input.driverId, input.approval)
      if (model) {
        try {
          created = await setInitialModel(created, model)
        } catch {
          showAppError(local('会话已创建，模型设置失败，请在发送前重新选择模型。',
            'Session created. Select the model again before sending.',
            '会話を作成しました。送信前にモデルを選び直してください。'))
        }
      }
      if (disposed) return null
      pending.value = null
      if (!native) {
        selectedSessionId.value = created.id
        showDetailOnNarrow.value = true
        detailLoading.value = false
      }
      update(created)
      return created
    } catch (error) {
      if (disposed) return null
      if (native && pending.value && selectedSessionId.value === id) {
        pending.value.lastError = local('会话创建失败，请检查账号与工作区后重试。',
          'Could not create the session. Check the account and workspace, then retry.',
          '会話を作成できません。アカウントとワークスペースを確認して再試行してください。')
      } else {
        pending.value = null
        showAppError(errorMessage(error))
      }
      return null
    } finally {
      creating.value = false
    }
  }

  async function switchWorkspace(workspace: string) {
    const detail = selectedDetail.value
    if (!detail || detail.driverId === 'gugu' || (!detail.draftSession && !nativeProviders[detail.driverId].switchWorkspace) || detail.id !== selectedSessionId.value ||
        detail.directoryId === workspace || detail.revision === undefined ||
        !canSendInSelected.value || isExternalRunActive(detail.state) || detail.queue?.length || savingPreference.value) return
    switchingIds.value.add(detail.id)
    try {
      update(await service.detail({ action: 'workspace', id: detail.id, workspace, revision: detail.revision }))
    } catch {
      if (!disposed) showAppError(local(
        '工作区切换失败，请检查目录授权和智能体连接后重试。',
        'Could not switch workspace. Check folder access and the agent connection.',
        'ワークスペースの切り替えに失敗しました。フォルダの権限と接続を確認してください。',
      ))
    } finally {
      switchingIds.value.delete(detail.id)
    }
  }

  const savingPreference = ref(false)
  const changingMcp = ref<ExternalAgentDriverId | null>(null)
  async function toggleMcp(conn: ExternalAgentConnection) {
    const { driverId, displayName } = conn
    if (driverId === 'gugu' || changingMcp.value || (!conn.mcpEnabled && conn.state !== 'available')) return
    const enabled = !conn.mcpEnabled
    changingMcp.value = driverId
    try {
      const action = enabled ? local('启用', 'Enable', '有効にする') : local('停用', 'Disable', '無効にする')
      const confirmed = await confirmDialog({
        title: displayName + ' · ' + local('咕咕 MCP', 'Gugu MCP', 'Gugu MCP'),
        message: enabled
          ? local(
              '从下一轮起，此客户端可读写当前账号的项目、日历、笔记、画布与会话。删除仍需确认，内容可能发送给模型服务商。',
              'From the next turn, this client can read and edit your projects, calendar, notes, canvases and chats. Deletion still requires confirmation; content may be sent to the model provider.',
              '次のターンから、このクライアントはプロジェクト、予定、ノート、キャンバス、会話を読み書きできます。削除は確認あり。内容はモデル提供元に送信される場合があります。',
            )
          : local(
              '立即停用此客户端所有会话的咕咕 MCP 权限？',
              'Revoke Gugu MCP access for all sessions of this client?',
              'このクライアントの全会話の Gugu MCP 権限を直ちに取り消しますか？',
            ),
        confirmText: action,
        cancelText: label('取消'),
        tone: enabled ? 'neutral' : 'danger',
      })
      if (!confirmed || disposed || !connections.value.includes(conn)) return
      const mcpEnabled = await service.setMcp(driverId, enabled)
      for (const item of connections.value) if (item.driverId === driverId) item.mcpEnabled = mcpEnabled
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      changingMcp.value = null
    }
  }
  function applySavedPreference(detail: ExternalSessionDetail) {
    update(detail)
    if (!disposed && selectedSessionId.value === detail.id && isExternalRunActive(detail.state))
      showAppSuccess(local('设置将在下一轮生效', 'Settings apply next turn', '次のターンから適用されます'))
  }

  async function toggleApproval(targetMode?: ApprovalMode) {
    const detail = selectedDetail.value
    if (!detail || detail.driverId === 'gugu' || detail.revision === undefined || savingPreference.value || !canConfigureSelected.value) return
    const supported = nativeProviders[detail.driverId].approvals
    const mode = targetMode ?? (detail.approval === 'confirm' ? supported.find(item => item !== 'confirm') ?? 'confirm' : 'confirm')
    if (mode === detail.approval || !supportsApprovalMode(detail.driverId, mode)) return
    const revision = detail.revision
    savingPreference.value = true
    try {
      // 智能授权交给客户端原生风险判断，直接切换；仅完全授权弹出高危确认。
      if (mode === 'full' && !(await confirmAutomaticApproval(detail.driverId, mode))) return
      if (selectedSessionId.value !== detail.id || selectedDetail.value?.revision !== revision || !canConfigureSelected.value) return
      applySavedPreference(await service.detail({ action: 'approval', id: detail.id, mode, revision }))
      rememberApproval(detail.driverId, mode)
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      savingPreference.value = false
    }
  }

  const pendingModel = ref<{ id: string; model: string; effort?: string }>()
  const displayedDetail = computed(() => {
    const detail = selectedDetail.value
    const pending = pendingModel.value
    if (!pending || detail?.id !== pending.id) return detail
    return { ...detail, selectedModelId: pending.model, effort: pending.effort }
  })

  async function selectModel(model: string, effort?: string) {
    const id = selectedSessionId.value
    if (!id || !canConfigureSelected.value || savingPreference.value) return
    savingPreference.value = true
    try {
      pendingModel.value = { id, model, effort }
      applySavedPreference(await service.detail({ action: 'model', id, model, effort }))
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      pendingModel.value = undefined
      savingPreference.value = false
    }
  }

  async function renameSession(id: string, title: string) {
    if (id === pending.value?.id) return
    try {
      if (isGuguSessionId(id)) await renameRealGuguSession(id, title)
      else {
        const result = await service.detail({ action: 'rename', id, title })
        title = result.title
        if (selectedDetail.value?.id === id) selectedDetail.value.titleSync = result.titleSync
        if (result.titleSync === 'local') showAppSuccess(local(
          '此智能体未提供原生改名接口，标题仅保存在咕咕。',
          'This agent does not support native renaming. Title saved in Gugu only.',
          'このエージェントは名前変更に未対応のため、タイトルは Gugu にのみ保存されました。',
        ))
        if (result.titleSync === 'pending') showAppSuccess(local(
          '标题已保存，本轮对话结束后同步到原生会话。',
          'Title saved. It will sync after the conversation turn ends.',
          'タイトルを保存しました。ターン終了後に同期します。',
        ))
      }
      const row = sessions.value.find((s) => s.id === id)
      if (row) row.title = title
      if (selectedDetail.value?.id === id) selectedDetail.value.title = title
    } catch (error) {
      showAppError(errorMessage(error))
    }
  }

  async function changeQueue(id: string, change: QueueChange) {
    if (disposed || selectedSessionId.value !== id) return false
    try {
      update(await service.detail({ action: 'queue', id, change }))
      return true
    } catch (error) {
      showAppError(errorMessage(error))
      return false
    }
  }

  async function sendCurrentMessage(files: MediaContent[], text: string, references: string[], steer = false) {
    const detail = selectedDetail.value
    if (!detail || (!text && !files.length) || !canSendInSelected.value || savingPreference.value) return false
    const original = drafts.read(detail.id)
    const clientId = crypto.randomUUID()
    sending.value = true
    const enqueue = isExternalRunActive(detail.state) || !!detail.queue?.length
    if (!enqueue) selectedDetail.value = {
      ...detail,
      state: 'recorded',
      messages: [
        ...detail.messages,
        {
          id: clientId,
          role: 'user',
          ...displayTurn(text, original?.references.flatMap(({ type, id, label }) =>
            type === 'file' || type === 'folder' ? [{ type, id: String(id), label }] : [])),
          media: files,
          createdAt: new Date().toISOString(),
        },
      ],
    }
    try {
      const result = await service.detail({ action: 'send', id: detail.id, directoryId: detail.directoryId,
        text, files, references, clientId, ...(enqueue && { enqueue: true as const }) })
      if (original) clearDraft(detail.id, original)
      update(result)
      const queued = result.queue?.find(row => row.clientId === clientId)
      if (steer && queued && detail.steerDelivery && detail.steerDelivery === result.steerDelivery && !result.queuePaused)
        await changeQueue(detail.id, { kind: 'steer', key: queued.key, version: queued.version, delivery: detail.steerDelivery })
      return true
    } catch (error) {
      if (!enqueue && selectedDetail.value?.messages.at(-1)?.id === clientId) {
        selectedDetail.value = detail
      }
      showAppError(errorMessage(error))
      return false
    } finally {
      sending.value = false
    }
  }

  async function respondInteraction(payload: { requestId?: string; optionId?: string; answer?: string; followUp?: string }): Promise<boolean> {
    const detail = selectedDetail.value
    if (!detail?.pendingInteraction || (payload.requestId && payload.requestId !== detail.pendingInteraction.requestId)) return false
    const followUp = payload.followUp?.trim()
    try {
      const result = await service.detail({
        action: 'respond',
        id: detail.id,
        requestId: detail.pendingInteraction.requestId,
        payload: {
          ...(payload.optionId !== undefined && { optionId: payload.optionId }),
          ...(payload.answer !== undefined && { answer: payload.answer }),
        },
      })
      update(result)
      if (!followUp || selectedSessionId.value !== result.id) return true
      // 问卷协议不接受自由文本：取消提问后把自定义答案作为下一条消息发送；仍在收尾时先入队，等本轮结束自动发出。
      const enqueue = isExternalRunActive(result.state) || !!result.queue?.length
      try {
        update(await service.detail({
          action: 'send',
          id: result.id,
          directoryId: result.directoryId,
          text: followUp,
          files: [],
          references: [],
          clientId: crypto.randomUUID(),
          ...(enqueue && { enqueue: true as const }),
        }))
      } catch (error) {
        showAppError(errorMessage(error))
      }
      return true
    } catch (error) {
      showAppError(errorMessage(error))
      return false
    }
  }

  async function cancelCurrentTurn() {
    const id = selectedSessionId.value
    if (!id) return
    try {
      update(await service.detail({ action: 'cancel', id }))
    } catch (error) {
      showAppError(errorMessage(error))
    }
  }

  // 只补查当前打开的会话，给退出中的客户端留出释放写锁的时间。
  watch([recoveryEpoch, () => {
    const detail = selectedDetail.value
    return detail?.state === 'unknown' && detail.driverId !== 'gugu' && detail.id === selectedSessionId.value
      ? detail.id : null
  }], ([, id], _, cleanup) => {
    if (!id || !pageActive.value || document.hidden) return
    let cancelled = false
    let timeout: ReturnType<typeof setTimeout>
    const retry = async (delay: number) => {
      if (cancelled || disposed || selectedSessionId.value !== id || selectedDetail.value?.state !== 'unknown') return
      try {
        const result = await service.detail({ action: 'reconcile', id })
        if (!cancelled && selectedSessionId.value === id && selectedDetail.value?.state === 'unknown') update(result)
      } catch {
        // 宿主重连期间按退避间隔重试，绝不重发上一轮输入。
      }
      if (!cancelled && delay < 32000) timeout = setTimeout(() => void retry(delay * 2), delay * 2)
    }
    timeout = setTimeout(() => void retry(2000), 2000)
    cleanup(() => { cancelled = true; clearTimeout(timeout) })
  })

  async function reconcileCurrentSession() {
    const detail = selectedDetail.value
    if (!detail || reconciling.value) return
    if (opening.value) {
      await createSession({driverId:detail.driverId, workspace:detail.directoryId!, approval:detail.approval}, true, detail.selectedModelId)
      return
    }
    reconciling.value = true
    try {
      const updated = await service.detail({ action: 'reconcile', id: detail.id })
      update(updated)
      if (disposed || selectedSessionId.value !== detail.id) return
      if (updated.lastError && updated.state !== 'unknown') showAppError(updated.lastError)
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      reconciling.value = false
    }
  }

  async function deleteSession(targetId: string) {
    if (!targetId || targetId === pending.value?.id || optimisticDelete.isPending(targetId)) return
    const summary = sessions.value.find((item) => item.id === targetId)
    const detail = selectedDetail.value?.id === targetId ? selectedDetail.value : null
    const state = detail?.state ?? summary?.state
    const title = detail?.title ?? summary?.title ?? '该会话'
    const driverId = detail?.driverId ?? summary?.driverId
    if (!driverId) return
    const isGugu = driverId === 'gugu'
    if (!state) return
    const draft = !isGugu && (detail ?? summary)?.draftSession === true
    const removeBindingOnly = draft || (!isGugu && !nativeProviders[driverId].nativeDelete &&
      !connections.value.find(item => item.driverId === driverId)?.capabilities?.nativeDelete)
    if (isExternalRunActive(state) || ((isGugu || removeBindingOnly) && state === 'unknown')) {
      showAppError(
        isGugu
          ? label('当前会话正在回复，请先停止后再删除')
          : label('当前会话有在途任务，请先停止或核对后再删除'),
      )
      return
    }
    const nativeName = driverId !== 'gugu' ? nativeProviders[driverId].name : ''
    const missingOnly = state === 'unknown'
    const accepted = await confirmDialog({
      title: isGugu ? label('删除咕咕会话') : label('删除会话'),
      message: isGugu
        ? local(
            `确定删除内置咕咕会话「${title}」吗？此操作将移除该会话记录。`,
            `Delete “${title}” and its messages?`,
            `「${title}」と履歴を削除しますか？`,
          )
        : draft ? local(
            `删除未发送的会话草稿「${title}」？此操作无法撤销。`,
            `Delete the unsent draft “${title}”? This cannot be undone.`,
            `未送信の下書き「${title}」を削除しますか？元に戻せません。`,
          ) : removeBindingOnly ? local(
            `仅从咕咕移除「${title}」？${nativeName} 中的原生会话将保留。`,
            `Remove “${title}” from Gugu only? ${nativeName} will keep the session.`,
            `「${title}」を Gugu からのみ削除しますか？${nativeName} の会話は残ります。`,
          ) : missingOnly ? local(
            `仅在 ${nativeName} 确认「${title}」已不存在时清理咕咕里的记录。不会删除原生会话或中断任务。继续吗？`,
            `Remove “${title}” from Gugu only if ${nativeName} confirms it is missing? This will not delete a native session or interrupt a task.`,
            `${nativeName} で「${title}」が存在しない場合のみ Gugu の記録を削除します。元の会話や実行中のタスクには影響しません。続けますか？`,
          ) : driverId !== 'workbuddy' ? local(
            `删除咕咕中的 ${nativeName} 会话「${title}」及其历史？此操作无法撤销。${nativeName} 客户端里的原始记录不受影响。`,
            `Delete the ${nativeName} conversation “${title}” and its history in Gugu? This cannot be undone. Any original in the ${nativeName} app will be kept.`,
            `Gugu の ${nativeName} 会話「${title}」と履歴を削除しますか？元に戻せません。${nativeName} アプリの元の記録は残ります。`,
          ) : local(
            `删除「${title}」及其在 ${nativeName} 中的历史？如果原生会话已删除，只清理咕咕里的记录。此操作无法撤销。`,
            `Delete “${title}” and its history in ${nativeName}? If already deleted there, only the Gugu entry will be removed. This cannot be undone.`,
            `「${title}」と ${nativeName} の履歴を削除しますか？削除済みの場合は Gugu の記録のみ削除します。元に戻せません。`,
          ),
      confirmText: label('删除'),
      cancelText: label('取消'),
      tone: 'danger',
    })
    if (!accepted || disposed) return
    const endPending = optimisticDelete.begin(targetId)
    if (!endPending) return
    const handle = optimisticDelete.remove(targetId)
    const snapshot = detail ?? handle?.removed ?? summary
    const wasSelected = selectedSessionId.value === targetId
    const previousDetail = wasSelected ? detail : null
    if (wasSelected) {
      selectedSessionId.value = sessions.value[0]?.id ?? null
      selectedDetail.value = null
      showDetailOnNarrow.value = false
      if (selectedSessionId.value) void selectSession(selectedSessionId.value, { openOnNarrow: false })
    }
    const rollback = () => {
      handle?.rollback()
      if (disposed) return
      if (wasSelected && selectedSessionId.value !== targetId) {
        selectedSessionId.value = targetId
        if (previousDetail) selectedDetail.value = previousDetail
      }
    }
    let localOnly = false
    try {
      if (isGugu) await deleteRealGuguSession(targetId)
      else if (removeBindingOnly) {
        if (!snapshot?.sessionNumber) throw new Error()
        await service.removeLocal(targetId, snapshot.sessionNumber, snapshot.updatedAt)
        localOnly = true
      } else {
        const result = await service.deleteSession(targetId, missingOnly).catch(error => {
          if (missingOnly || !snapshot?.sessionNumber) throw error
          return 'unavailable' as const
        })
        if (result) {
          if (disposed || !snapshot?.sessionNumber) {
            rollback()
            return
          }
          const busy = result === 'writer_busy'
          const confirmed = await confirmDialog({
            title: busy
              ? local(`${nativeName} 仍占用会话`, `${nativeName} still holds this session`, `${nativeName} が会話を使用中です`)
              : local('无法确认原生会话已删除', 'Native deletion unconfirmed', '元の会話の削除を確認できません'),
            message: local(
              `仅从咕咕移除「${title}」及其本地记录？此操作无法撤销，不会再向 ${nativeName} 请求删除，也不会停止原生任务。`,
              `Remove “${title}” and its local records from Gugu only? This cannot be undone. No further deletion request will be sent to ${nativeName} and native tasks will not be stopped.`,
              `「${title}」とローカル記録を Gugu からのみ削除しますか？元に戻せません。${nativeName} に再度削除を要求せず、実行中のタスクも停止しません。`,
            ),
            confirmText: local('仅从咕咕移除', 'Remove from Gugu only', 'Gugu からのみ削除'),
            cancelText: label('取消'),
            tone: 'danger',
          })
          if (!confirmed || disposed) {
            rollback()
            return
          }
          await service.removeLocal(targetId, snapshot.sessionNumber, snapshot.updatedAt)
          localOnly = true
        }
      }
      clearDraft(targetId)
      showAppSuccess(localOnly ? local('已从咕咕移除', 'Removed from Gugu', 'Gugu から削除しました')
        : isGugu ? label('已删除咕咕会话') : label('已删除会话'))
    } catch (error) {
      rollback()
      showAppError(errorMessage(error))
    } finally {
      handle?.release()
      endPending()
    }
  }

  return {
    creating,
    opening,
    initialLoading,
    refreshing,
    connections,
    sessions,
    filteredSessions,
    syncGuguPhase,
    selectedSessionId,
    selectedDetail,
    detailFromCache,
    displayedDetail,
    selectedConnection,
    detailLoading,
    driverFilter,
    searchQuery,
    drafts,
    draftText,
    draftIds: drafts.draftIds,
    sending,
    reconciling,
    listScrollTop,
    showDetailOnNarrow,
    sessionBadges,
    canSendInSelected,
    canConfigureSelected,
    loggingIn,
    loadInitial: () => refreshAll(false),
    refreshAll,
    refreshUsage,
    probe,
    locate,
    locating,
    selectSession,
    openSessionNumber,
    backToListOnNarrow,
    listModels: service.models,
    setInitialModel: async (detail: ExternalSessionDetail, model: string) => update(await setInitialModel(detail, model)),
    createSession,
    switchWorkspace,
    switchingWorkspace,
    selectModel,
    changingMcp,
    toggleMcp,
    toggleApproval,
    savingPreference,
    sendCurrentMessage,
    changeQueue,
    respondInteraction,
    cancelCurrentTurn,
    reconcileCurrentSession,
    renameSession,
    deleteSession,
  }
}
