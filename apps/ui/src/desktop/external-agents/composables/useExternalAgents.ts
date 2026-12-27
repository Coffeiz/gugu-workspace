import { isExternalRunActive, nativeDrivers, nativeProviders } from '@gugu/external-agents/contracts'
import { label, local } from '../utils/locale'
import { computed, onScopeDispose, ref } from 'vue'
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import { errorMessage, showAppError, showAppSuccess } from '@/composables/core/useAppToast'
import { createExternalClient } from '../client'
import {
  renameRealGuguSession,
  createGuguConnection,
  createRealGuguSession,
  selectGuguModel,
  deleteRealGuguSession,
  getRealGuguSession,
  isGuguSessionId,
  listRealGuguSessions,
} from '../guguService'
import type {
  CreateExternalSessionInput,
  MediaContent,
  NativeDriver,
  ExternalAgentConnection,
  ExternalAgentDriverId,
  ExternalSessionDetail,
  ExternalSessionSummary,
} from '../types'

export function useExternalAgents(service = createExternalClient()) {
  const initialLoading = ref(true)
  const refreshing = ref(false)
  const connections = ref<ExternalAgentConnection[]>([])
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

  const pending = ref<ExternalSessionDetail | null>(null)
  const creating = ref(false)
  const opening = computed(() => !!pending.value && pending.value.id === selectedSessionId.value)
  const selectedConnection = computed(() => {
    const detail = selectedDetail.value
    if (!detail) return null
    return connections.value.find((item) => item.driverId === detail.driverId) ?? null
  })

  const filteredSessions = computed(() => {
    const query = searchQuery.value.trim().toLowerCase()
    const rows = pending.value && creating.value
      ? [pending.value, ...sessions.value.filter(s => s.id !== pending.value?.id)]
      : sessions.value
    return rows.filter((item) => {
      if (driverFilter.value !== 'all' && item.driverId !== driverFilter.value) return false
      if (!query) return true
      return (
        item.title.toLowerCase().includes(query) ||
        item.workspace.toLowerCase().includes(query) ||
        item.lastPreview.toLowerCase().includes(query)
      )
    })
  })

  const switchingIds = ref(new Set<string>())
  const switchingWorkspace = computed(() => switchingIds.value.has(selectedSessionId.value ?? ''))
  const canConfigureSelected = computed(() => {
    const detail = selectedDetail.value
    if (!detail || opening.value || selectedConnection.value?.state !== 'available') return false
    if (detail.state === 'unknown') return false
    if (sending.value || switchingWorkspace.value) return false
    return true
  })

  const canSendInSelected = computed(() => canConfigureSelected.value && !!selectedDetail.value && !isExternalRunActive(selectedDetail.value.state))

  function upsertSummary(detail: ExternalSessionDetail) {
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

  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const dirty = new Set<string>()
  function update(detail: ExternalSessionDetail) {
    if (disposed) return
    upsertSummary(detail)
    if (selectedSessionId.value === detail.id) selectedDetail.value = detail
  }

  function clearMissingSelection() {
    const id = selectedSessionId.value
    if (!id || isGuguSessionId(id) || pending.value?.id === id || sessions.value.some(s => s.id === id)) return
    selectedSessionId.value = null
    selectedDetail.value = null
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
    if (disposed || document.hidden || !nativeProviders[id].usageInterval || connection?.state !== 'available') return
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
      if (state && !state.refreshing) delay = Math.max(1, state.nextAt - Date.now())
    } catch {
      if (!current()) return
      connection.usageState = {
        expired: false, ...connection.usageState,
        failed: true, refreshing: false, nextAt: Date.now() + delay,
      }
    }
    if (!document.hidden) usageTimers.set(id, setTimeout(() => void refreshUsage(id), delay))
  }

  function foreground() {
    if (document.hidden) {
      nativeDrivers.forEach(clearUsageTimer)
      return
    }
    for (const id of nativeDrivers) {
      if (!refreshing.value) syncCatalog(id)
      void refreshUsage(id)
    }
  }
  window.addEventListener('focus', foreground)
  document.addEventListener('visibilitychange', foreground)

  const loggingIn = ref(false)
  const probing = new Set<ExternalAgentDriverId>()
  // 主进程维护唯一的执行状态。增量通知合并读取，离开页面不会中断任务。
  const unsubscribe = service.subscribe?.((id) => {
    const usage = nativeDrivers.find(key => id === 'usage:' + key)
    if (usage) return void refreshUsage(usage)
    const driver = nativeDrivers.find(key => id === 'connection:' + key)
    if (driver) {
      if (!probing.has(driver)) void probe(driver, false)
      return
    }
    dirty.add(id)
    if (timer) return
    timer = setTimeout(async () => {
      timer = undefined
      const current = selectedSessionId.value
      const read = current && dirty.has(current)
      dirty.clear()
      try {
        const rows = await service.list()
        if (disposed) return
        sessions.value = [...sessions.value.filter((s) => s.driverId === 'gugu'), ...rows].sort((a, b) =>
          b.updatedAt.localeCompare(a.updatedAt),
        )
        clearMissingSelection()
        if (read && current && rows.some((s) => s.id === current))
          update(await service.detail({ action: 'read', id: current }))
      } catch (e) {
        if (!disposed) showAppError(errorMessage(e))
      }
    }, 60)
  })
  onScopeDispose(() => {
    disposed = true
    window.removeEventListener('focus', foreground)
    document.removeEventListener('visibilitychange', foreground)
    nativeDrivers.forEach(clearUsageTimer)
    clearTimeout(timer)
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
      if (login) loggingIn.value = true
      const updated = await (login ? service.probe(driverId, true, true) : service.probe(driverId, force))
      if (disposed) return
      if (updated.state === 'available')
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
      if (login) loggingIn.value = false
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

  async function refreshAll(force = true) {
    if (refreshing.value) return
    refreshing.value = true
    try {
      const connectionsReady = Promise.all(nativeDrivers.map(id => {
        const available = connections.value.some(c => c.driverId === id && c.state === 'available')
        return probe(id, force && !available, false, force)
      }))
      const [gugu, native] = await Promise.allSettled([listRealGuguSessions(), service.list()])
      connections.value = [
        createGuguConnection(gugu.status === 'fulfilled' ? 'available' : 'error'),
        ...connections.value.filter((c) => c.driverId !== 'gugu'),
      ]
      sessions.value = [
        ...(gugu.status === 'fulfilled' ? gugu.value : []),
        ...(native.status === 'fulfilled' ? native.value : []),
      ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      if (native.status === 'rejected') showAppError(errorMessage(native.reason))
      initialLoading.value = false
      clearMissingSelection()
      if (pendingSessionNumber !== undefined) {
        openSessionNumber(pendingSessionNumber)
        pendingSessionNumber = undefined
      } else if (!selectedSessionId.value && sessions.value[0])
        void selectSession(sessions.value[0].id, { openOnNarrow: false })
      await connectionsReady
    } finally {
      refreshing.value = false
      initialLoading.value = false
    }
  }

  async function selectSession(sessionId: string, options: { openOnNarrow?: boolean } = {}) {
    const target = sessions.value.find(s => s.id === sessionId)
    if (target && !refreshing.value) syncCatalog(target.driverId)
    if (selectedDetail.value?.id === sessionId) {
      if (options.openOnNarrow !== false) showDetailOnNarrow.value = true
      return
    }
    selectedDetail.value = null
    draftText.value = ''
    selectedSessionId.value = sessionId
    if (options.openOnNarrow !== false) showDetailOnNarrow.value = true
    if (pending.value?.id === sessionId) {
      selectedDetail.value = pending.value
      detailLoading.value = false
      return
    }
    detailLoading.value = true
    try {
      const detail = isGuguSessionId(sessionId)
        ? await getRealGuguSession(sessionId)
        : await service.detail({ action: 'read', id: sessionId })
      // 读取原生历史时可能已自动核对投递。只更新仍在列表中的会话，避免迟到的读取复活已删除项。
      if (disposed) return
      if (isGuguSessionId(sessionId) || !target) {
        if (selectedSessionId.value === sessionId) selectedDetail.value = detail
      } else if (sessions.value.some(item => item.id === sessionId)) update(detail)
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      if (selectedSessionId.value === sessionId) detailLoading.value = false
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

  async function createSession(input: CreateExternalSessionInput, retry = false, model?: string) {
    if (creating.value) return null
    creating.value = true
    const native = input.driverId !== 'gugu'
    const id = retry && pending.value ? pending.value.id : crypto.randomUUID()
    try {
      if (native) {
        if (!retry) {
          draftText.value = ''
          searchQuery.value = ''
          if (driverFilter.value !== 'all') driverFilter.value = input.driverId
        }
        pending.value = {
          id, selectedModelId: model, driverId: input.driverId, directoryId: input.workspace, workspace: input.workspace,
          title: local('正在创建会话…', 'Creating session…', '会話を作成中…'),
          approval: 'confirm', state: 'idle', messages: [], pendingInteraction: null,
          lastPreview: '', messageCount: 0, hasPendingInteraction: false, updatedAt: new Date().toISOString(),
        }
        selectedSessionId.value = id
        selectedDetail.value = pending.value
        showDetailOnNarrow.value = true
        detailLoading.value = false
      }
      let created = native
        ? await service.detail({action: 'create', id, input})
        : await createRealGuguSession(input.title)
      if (disposed) return null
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
        draftText.value = ''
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
        !canSendInSelected.value || savingPreference.value || draftText.value) return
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
              '从下一轮起，此客户端在当前账号下的所有新旧会话均可读取非 IM 会话、按审批模式发送消息、查询模型和工作区信息，并申请修改模型或切换会话工作区。内容可能发送给模型服务商。',
              'From the next turn, all existing and new sessions of this client on this account can read non-IM chats, send messages under the approval mode, query models and workspace information, and request model or session workspace changes. Content may be sent to the model provider.',
              '次のターンから、このアカウントの同じクライアントの全会話で、IM 以外の会話の閲覧、承認設定に従った送信、モデルと作業領域の照会、モデル変更や会話の作業領域の切り替え申請が可能になります。内容はモデル提供元に送信される場合があります。',
            )
          : local('立即撤销此客户端在当前账号下所有会话的咕咕 MCP 权限？',
              'Revoke Gugu MCP access immediately for all sessions of this client on this account?',
              'このアカウントでこのクライアントの全会話の Gugu MCP 権限を直ちに取り消しますか？'),
        confirmText: action,
        cancelText: label('取消'),
        tone: 'danger',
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

  async function toggleApproval() {
    const detail = selectedDetail.value
    if (!detail || detail.driverId === 'gugu' || !nativeProviders[detail.driverId].automatic || detail.revision === undefined || savingPreference.value || !canConfigureSelected.value) return
    const revision = detail.revision
    savingPreference.value = true
    try {
      const mode = detail.approval === 'auto' ? 'confirm' : 'auto'
      if (
        mode === 'auto' &&
        !(await confirmDialog({
          title: local('开启自动批准？', 'Enable automatic approval?', '自動承認を有効にしますか？'),
          message: (detail.driverId === 'codex'
              ? local(
                  '此会话中的 Codex 将获得完全访问权限，可以在工作区外读写文件、运行命令和访问网络，不再逐项确认。',
                  'Codex will have full access for this session, including files outside the workspace, commands and network access without further approval.',
                  'この会話の Codex にフルアクセスを許可します。確認なしで作業領域外のファイル操作、コマンド実行、通信ができます。',
                )
              : detail.driverId === 'workbuddy' ? local(
                  'WorkBuddy 将使用原生自动模式判断工具请求，部分操作仍需确认。',
                  'WorkBuddy will use its native auto mode. Some operations may still require confirmation.',
                  'WorkBuddy の自動モードを使用します。一部の操作では引き続き確認が必要です。',
                )
              : detail.driverId === 'dsh' ? local(
                  'DeepSeek Harness 的工具请求将自动获得单次许可，包括执行命令、修改文件和访问网络。原生沙箱限制仍然有效。',
                  'Automatically approve one-time DeepSeek Harness requests for commands, file changes and network access. Sandbox restrictions still apply.',
                  'DeepSeek Harness のコマンド、ファイル変更、通信を一回ずつ自動承認します。サンドボックスの制限は維持されます。',
                )
              : local(
                  '此会话中的 Antigravity 将在沙箱内自动批准工具操作。',
                  'Antigravity will automatically approve tool actions inside the sandbox for this session.',
                  'この会話の Antigravity はサンドボックス内でツール操作を自動承認します。',
                )) + local(
            '从下一轮起生效，重启后保留，切换工作区或账号后恢复请求确认。',
            ' Applies from the next turn and persists after restart. Switching workspaces or accounts restores approval prompts.',
            '次のターンから適用され、再起動後も有効です。ワークスペースまたはアカウントを切り替えると確認モードに戻ります。',
          ),
          confirmText: local('自动批准', 'Auto-approve', '自動承認'),
          cancelText: label('取消'),
          tone: 'danger',
        }))
      )
        return
      if (selectedSessionId.value !== detail.id || selectedDetail.value?.revision !== revision || !canConfigureSelected.value) return
      applySavedPreference(await service.detail({ action: 'approval', id: detail.id, mode, revision }))
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      savingPreference.value = false
    }
  }

  async function selectModel(model: string, effort?: string) {
    const id = selectedSessionId.value
    if (!id || !canConfigureSelected.value || savingPreference.value) return
    savingPreference.value = true
    try {
      applySavedPreference(await service.detail({ action: 'model', id, model, effort }))
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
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

  async function sendCurrentMessage(files: MediaContent[], text: string, references: string[]) {
    const detail = selectedDetail.value
    const original = draftText.value
    if (!detail || (!text && !files.length) || !canSendInSelected.value || savingPreference.value) return false
    const clientId = crypto.randomUUID()
    sending.value = true
    draftText.value = ''
    selectedDetail.value = {
      ...detail,
      state: 'recorded',
      messages: [
        ...detail.messages,
        {
          id: clientId,
          role: 'user',
          text,
          media: files,
          createdAt: new Date().toISOString(),
        },
      ],
    }
    try {
      update(
        await service.detail({ action: 'send', id: detail.id, directoryId: detail.directoryId, text, files, references, clientId }),
      )
      return true
    } catch (error) {
      if (selectedDetail.value?.messages.at(-1)?.id === clientId) {
        selectedDetail.value = detail
        if (!draftText.value) draftText.value = original
      }
      showAppError(errorMessage(error))
      return false
    } finally {
      sending.value = false
    }
  }

  async function respondInteraction(payload: { optionId?: string; answer?: string }) {
    const detail = selectedDetail.value
    if (!detail?.pendingInteraction) return
    try {
      update(
        await service.detail({
          action: 'respond',
          id: detail.id,
          requestId: detail.pendingInteraction.requestId,
          payload,
        }),
      )
    } catch (error) {
      showAppError(errorMessage(error))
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

  async function reconcileCurrentSession() {
    const detail = selectedDetail.value
    if (!detail || reconciling.value) return
    if (opening.value) {
      await createSession({driverId:detail.driverId, workspace:detail.directoryId!}, true, detail.selectedModelId)
      return
    }
    reconciling.value = true
    try {
      const updated = await service.detail({ action: 'reconcile', id: detail.id })
      update(updated)
      if (disposed || selectedSessionId.value !== detail.id) return
      if (updated.reviewDelivery) {
        const name = detail.driverId === 'gugu' ? label('咕咕') : nativeProviders[detail.driverId].name
        const confirmed = await confirmDialog({
          title: local('已确认上次任务结束？', 'Has the previous task stopped?', '前のタスクは終了しましたか？'),
          message: local(
            `无法自动确认上次任务的结果。请先在 ${name} 确认任务已结束。继续后可发送新消息，不会重发上次请求，也不会停止仍在运行的任务。`,
            `Check in ${name} that the previous task has stopped. Continuing enables new messages without resending or stopping the previous task.`,
            `${name} で前のタスクが終了したことを確認してください。続行すると新しいメッセージを送信できます。前の依頼を再送したり停止したりしません。`,
          ),
          confirmText: local('已结束，继续会话', 'Continue session', '終了を確認して続行'),
          cancelText: label('取消'),
        })
        if (!confirmed || disposed || selectedSessionId.value !== detail.id) return
        update(await service.detail({ action: 'acknowledge', id: detail.id, delivery: updated.reviewDelivery, confirmed: true }))
      } else if (!updated.lastError && updated.state !== 'unknown') showAppSuccess(label('已完成原生会话状态核对'))
      else if (updated.lastError) showAppError(updated.lastError)
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      reconciling.value = false
    }
  }

  async function deleteSession(targetId: string) {
    if (!targetId || targetId === pending.value?.id) return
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
          ) : driverId === 'codex' ? local(
            `删除咕咕中的 Codex 会话「${title}」及其历史？此操作无法撤销。Codex 客户端里的原始记录不受影响。`,
            `Delete the Codex conversation “${title}” and its history in Gugu? This cannot be undone. Any original in the Codex app will be kept.`,
            `Gugu の Codex 会話「${title}」と履歴を削除しますか？元に戻せません。Codex アプリの元の記録は残ります。`,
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
    let localOnly = false
    try {
      if (isGugu) await deleteRealGuguSession(targetId)
      else if (removeBindingOnly) {
        const snapshot = detail ?? summary
        if (!snapshot?.sessionNumber) throw new Error()
        await service.removeLocal(targetId, snapshot.sessionNumber, snapshot.updatedAt)
        localOnly = true
      } else {
        const snapshot = detail ?? summary
        const result = await service.deleteSession(targetId, missingOnly).catch(error => {
          if (missingOnly || !snapshot?.sessionNumber) throw error
          return 'unavailable' as const
        })
        if (result) {
          if (disposed || !snapshot?.sessionNumber || !sessions.value.some(s => s.id === targetId)) return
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
          if (!confirmed || disposed) return
          await service.removeLocal(targetId, snapshot.sessionNumber, snapshot.updatedAt)
          localOnly = true
        }
      }
      sessions.value = sessions.value.filter((item) => item.id !== targetId)
      if (selectedSessionId.value === targetId) {
        selectedSessionId.value = sessions.value[0]?.id ?? null
        selectedDetail.value = null
        showDetailOnNarrow.value = false
        if (selectedSessionId.value) await selectSession(selectedSessionId.value, { openOnNarrow: false })
      }
      showAppSuccess(localOnly ? local('已从咕咕移除', 'Removed from Gugu', 'Gugu から削除しました')
        : isGugu ? label('已删除咕咕会话') : label('已删除会话'))
    } catch (error) {
      showAppError(errorMessage(error))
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
    selectedSessionId,
    selectedDetail,
    selectedConnection,
    detailLoading,
    driverFilter,
    searchQuery,
    draftText,
    sending,
    reconciling,
    listScrollTop,
    showDetailOnNarrow,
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
    respondInteraction,
    cancelCurrentTurn,
    reconcileCurrentSession,
    renameSession,
    deleteSession,
  }
}
