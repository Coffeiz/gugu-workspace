import HarnessUsageIndicator from '@desktop/external-agents/components/HarnessUsageIndicator.vue'
// @vitest-environment jsdom
import { local } from '@desktop/external-agents/utils/locale'
import AgentSettings from '@desktop/external-agents/components/AgentSettings.vue'
import ConnectionCards from '@desktop/external-agents/components/ConnectionCards.vue'
import { createGuguConnection } from '@desktop/external-agents/guguService'
import { i18n } from '@/i18n'
import { createApp, h, nextTick, effectScope } from 'vue'
import { expect, it, vi } from 'vitest'
import { useConfirmDialog } from '@/composables/core/useConfirmDialog'
import { useExternalAgents } from '@desktop/external-agents/composables/useExternalAgents'
import { createExternalClient } from '@desktop/external-agents/client'

it.each(['codex', 'antigravity', 'dsh'] as const)('%s 删除前说明副本范围，取消与失败时保留会话', async (driverId) => {
  const scope = effectScope()
  const remove = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(undefined)
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), deleteSession: remove }))!
  const dialog = useConfirmDialog()
  vi.useFakeTimers()
  try {
    agents.sessions.value = [
      {
        id: 'test',
        driverId,
        title: '测试会话',
        workspace: 'personal',
        state: 'idle',
        updatedAt: '',
        messageCount: 0,
        hasPendingInteraction: false,
        lastPreview: '',
      },
    ]
    for (const [accepted, count] of [
      [false, 0],
      [true, 1],
      [true, 2],
    ] as const) {
      const pending = agents.deleteSession('test')
      expect(dialog.active.value?.tone).toBe('danger')
      expect(dialog.active.value?.message).toMatch(/原始记录不受影响|original in the .+ app will be kept|元の記録は残ります/)
      dialog.settle(accepted)
      await pending
      expect(remove).toHaveBeenCalledTimes(count)
      expect(agents.sessions.value).toHaveLength(count === 2 ? 0 : 1)
      vi.advanceTimersByTime(300)
    }
  } finally {
    dialog.cancelAll()
    scope.stop()
    vi.useRealTimers()
  }
})

it('点击创建立即打开会话，等待期间可输入，空会话登记后发送失败仍保留输入', async () => {
  const scope = effectScope()
  const creation = Promise.withResolvers<import('@desktop/external-agents/types').ExternalSessionDetail>()
  const reply = Promise.withResolvers<never>()
  const detail = vi.fn().mockReturnValueOnce(creation.promise).mockReturnValueOnce(reply.promise)
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail }))!
  try {
    agents.connections.value = [
      {
        driverId: 'codex',
        state: 'available',
        displayName: 'Codex',
        cliCommand: 'codex',
        installHint: '',
        capabilities: {
          discover: false,
          readHistory: true,
          resume: true,
          cancel: true,
          permission: true,
          question: true,
          modelSelect: true,
          image: false,
          audio: false,
          embeddedContext: false,
        },
      },
    ]
    const input = {driverId:'codex',workspace:'personal'} as const
    const creating = agents.createSession(input)
    const row = agents.selectedDetail.value!
    expect(detail).toHaveBeenCalledExactlyOnceWith({action:'create',id:row.id,input})
    expect(agents.filteredSessions.value[0]?.id).toBe(row.id)
    agents.draftText.value = '草稿'
    expect(await agents.sendCurrentMessage([], '草稿', [])).toBe(false)
    creation.resolve({...row, title:'新会话'})
    await creating
    expect(agents.draftText.value).toBe('草稿')
    expect(agents.sessions.value[0]).toMatchObject({id:row.id,messageCount:0,title:'新会话'})
    expect(detail).toHaveBeenCalledTimes(1)
    const sent = agents.sendCurrentMessage([], '草稿', [])
    expect(agents.selectedDetail.value?.messages[0]?.text).toBe('草稿')
    expect(await agents.sendCurrentMessage([], '草稿', [])).toBe(false)
    expect(detail).toHaveBeenLastCalledWith(expect.objectContaining({action:'send',id:row.id}))
    reply.reject(new Error())
    expect(await sent).toBe(false)
    expect(agents.draftText.value).toBe('草稿')
    expect(agents.selectedDetail.value?.messages).toEqual([])
  } finally {
    scope.stop()
  }
})

it('创建失败不保留虚假列表项，原地重试不丢失输入', async () => {
  const scope = effectScope()
  const detail = vi.fn().mockRejectedValueOnce(new Error())
  const agents = scope.run(() => useExternalAgents({...createExternalClient(), detail}))!
  try {
    await agents.createSession({driverId:'antigravity', workspace:'personal'})
    const row = agents.selectedDetail.value!
    expect(row.lastError).toBeTruthy()
    expect(agents.filteredSessions.value).toHaveLength(0)
    agents.draftText.value = '待发送'
    detail.mockResolvedValueOnce({...row, title:'空会话', lastError:undefined})
    await agents.reconcileCurrentSession()
    expect(agents.sessions.value[0]?.id).toBe(row.id)
    expect(agents.draftText.value).toBe('待发送')
  } finally {
    scope.stop()
  }
})

it('后台创建完成后不抢回用户已经切换的会话', async () => {
  const scope = effectScope()
  const creation = Promise.withResolvers<import('@desktop/external-agents/types').ExternalSessionDetail>()
  const detail = vi.fn().mockReturnValueOnce(creation.promise)
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail }))!
  try {
    const task = agents.createSession({ driverId: 'codex', workspace: 'personal' })
    const pending = agents.selectedDetail.value!
    detail.mockResolvedValueOnce({ ...pending, id: 'other', title: '另一个会话' })
    await agents.selectSession('other')
    agents.draftText.value = '继续输入'
    creation.resolve({ ...pending, title: '空会话' })
    await task
    expect(agents.selectedDetail.value?.id).toBe('other')
    expect(agents.draftText.value).toBe('继续输入')
    expect(agents.sessions.value[0]?.id).toBe(pending.id)
  } finally {
    scope.stop()
  }
})

it('打开中断会话后自动补查，不弹窗、不重发，恢复后停止查询', async () => {
  const scope = effectScope()
  const current = {
    id: 'test', sessionNumber: 2147483650, driverId: 'antigravity' as const, title: '测试', workspace: 'personal', state: 'unknown' as const,
    updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [], pendingInteraction: null,
  }
  vi.useFakeTimers()
  const detail = vi.fn().mockResolvedValueOnce(current).mockResolvedValueOnce({ ...current, state: 'recovered' })
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail }))!
  try {
    agents.selectedSessionId.value = current.id
    agents.selectedDetail.value = current
    await nextTick()
    await vi.advanceTimersByTimeAsync(60000)
    expect(agents.selectedDetail.value?.state).toBe('recovered')
    expect(detail.mock.calls.map(([command]) => command.action)).toEqual(['reconcile', 'reconcile'])
    expect(useConfirmDialog().active.value).toBeFalsy()
    agents.selectedDetail.value = current
    await nextTick()
    agents.selectedSessionId.value = 'other'
    await nextTick()
    await vi.advanceTimersByTimeAsync(60000)
    expect(detail).toHaveBeenCalledTimes(2)
  } finally {
    scope.stop()
    vi.useRealTimers()
  }
})

it('客户端无需选择会话即可授权，取消不变更，离线仍能撤销', async () => {
  const scope = effectScope()
  const setMcp = vi.fn(async (_id: string, enabled: boolean) => enabled)
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), setMcp }))!
  agents.connections.value = [
    { ...createGuguConnection(), driverId: 'codex', displayName: 'Codex' },
    { ...createGuguConnection('error'), driverId: 'antigravity', displayName: 'Antigravity' },
  ]
  const dialog = useConfirmDialog()
  const host = document.createElement('div')
  const app = createApp(() => h(ConnectionCards, {
    connections: agents.connections.value,
    changingMcp: agents.changingMcp.value,
    onToggleMcp: agents.toggleMcp,
  })).use(i18n)
  try {
    app.mount(host)
    for (const [accept, enabled] of [[false, false], [true, true], [false, true], [true, false]] as const) {
      const conn = agents.connections.value[0]!
      if (conn.state === 'available') {
        const button = host.querySelector<HTMLButtonElement>('button[aria-pressed]')!
        expect(button.getAttribute('aria-pressed')).toBe(String(!!conn.mcpEnabled))
        button.click()
        await nextTick()
        expect(button.disabled).toBe(true)
      } else {
        // 离线撤销仍可从独立设置页发起。
        void agents.toggleMcp(conn)
      }
      await vi.waitFor(() => expect(dialog.active.value?.title).toContain('Codex'))
      dialog.settle(accept)
      await vi.waitFor(() => expect(agents.changingMcp.value).toBeNull())
      await nextTick()
      expect(!!conn.mcpEnabled).toBe(enabled)
      if (enabled) agents.connections.value[0]!.state = 'error'
      await nextTick()
    }
    expect(setMcp.mock.calls).toEqual([['codex', true], ['codex', false]])
  } finally {
    dialog.cancelAll()
    app.unmount()
    scope.stop()
  }
})

it('待核对的外部会话可确认清理孤儿，取消不请求，确认也不允许删除原生历史', async () => {
  const scope = effectScope()
  const remove = vi.fn().mockResolvedValue(undefined)
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), deleteSession: remove }))!
  const dialog = useConfirmDialog()
  try {
    agents.sessions.value = [{
      id: 'orphan', driverId: 'antigravity', title: '测试', workspace: 'personal',
      state: 'unknown', updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '',
    }]
    for (const accepted of [false, true]) {
      const pending = agents.deleteSession('orphan')
      await vi.waitFor(() => expect(dialog.active.value?.message).toContain('Antigravity'))
      dialog.settle(accepted)
      await pending
      expect(agents.sessions.value).toHaveLength(accepted ? 0 : 1)
      if (!accepted) expect(remove).not.toHaveBeenCalled()
    }
    expect(remove).toHaveBeenCalledExactlyOnceWith('orphan', true)
  } finally {
    dialog.cancelAll()
    scope.stop()
  }
})

it('后台移除选中的外部会话后清空详情，切回应用不唤醒闲置驱动，离开页面后停止监听', async () => {
  const scope = effectScope()
  let publish!: (id: string) => void
  const syncCatalog = vi.fn().mockResolvedValue(undefined)
  const agents = scope.run(() => useExternalAgents({
    ...createExternalClient(), syncCatalog,
    subscribe(cb) { publish = cb; return () => {} },
    list: async () => [],
  }))!
  try {
    agents.selectedSessionId.value = 'removed'
    window.dispatchEvent(new Event('focus'))
    expect(syncCatalog).not.toHaveBeenCalled()
    publish('removed')
    await vi.waitFor(() => expect(agents.selectedSessionId.value).toBeNull())
    expect(agents.selectedDetail.value).toBeNull()
  } finally {
    scope.stop()
  }
  window.dispatchEvent(new Event('focus'))
  expect(syncCatalog).not.toHaveBeenCalled()
})

it.each(['writer_busy', 'failed'])('原生删除返回 %s 后可独立取消或确认仅从咕咕移除', async reason => {
  const scope = effectScope()
  const remove = vi.fn(async () => {
    if (reason === 'failed') throw new Error()
    return 'writer_busy' as const
  })
  const removeLocal = vi.fn().mockResolvedValue(undefined)
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), deleteSession: remove, removeLocal }))!
  const dialog = useConfirmDialog()
  try {
    agents.sessions.value = [{
      id: 'test', driverId: 'codex', title: '测试', workspace: 'personal', sessionNumber: 2147483648,
      state: 'completed', updatedAt: 'today', messageCount: 1, hasPendingInteraction: false, lastPreview: '',
    }]
    for (const confirmed of [false, true]) {
      const task = agents.deleteSession('test')
      await vi.waitFor(() => expect(dialog.active.value?.message).toContain('Codex'))
      dialog.settle(true)
      await vi.waitFor(() => expect(dialog.active.value?.confirmText).toMatch(/^(仅从咕咕移除|Remove from Gugu only|Gugu からのみ削除)$/))
      expect(dialog.active.value?.tone).toBe('danger')
      dialog.settle(confirmed)
      await task
      expect(agents.sessions.value).toHaveLength(confirmed ? 0 : 1)
      if (!confirmed) expect(removeLocal).not.toHaveBeenCalled()
    }
    expect(remove).toHaveBeenCalledTimes(2)
    expect(removeLocal).toHaveBeenCalledExactlyOnceWith('test', 2147483648, 'today')
  } finally {
    dialog.cancelAll()
    scope.stop()
  }
})

it('连接变更只读主进程快照，手动重连才强制探测，离开页面后不再活动', async () => {
  const scope = effectScope()
  let publish!: (id: string) => void
  const probe = vi.fn(async (driverId: 'codex' | 'antigravity', force = false) => ({
    ...createGuguConnection(force ? 'available' : 'error'), driverId,
  }))
  const agents = scope.run(() => useExternalAgents({
    ...createExternalClient(), probe, syncCatalog: async () => {},
    subscribe(cb) { publish = cb; return () => {} },
  }))!
  try {
    publish('connection:codex')
    await vi.waitFor(() => expect(agents.connections.value[0]?.state).toBe('error'))
    expect(probe).toHaveBeenCalledWith('codex', false)
    await agents.probe('codex')
    expect(probe).toHaveBeenLastCalledWith('codex', true)
    expect(agents.connections.value[0]?.state).toBe('available')
  } finally {
    scope.stop()
  }
  publish('connection:codex')
  expect(probe).toHaveBeenCalledTimes(2)
})

it.each(['codex', 'antigravity', 'workbuddy'] as const)('%s 按会话能力切换目录，保留纯文字草稿且切换期间禁止发送', async driverId => {
  const scope = effectScope()
  const pending = Promise.withResolvers<import('@desktop/external-agents/types').ExternalSessionDetail>()
  const detail = vi.fn().mockReturnValue(pending.promise)
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail }))!
  try {
    const session = {
      id: 'original', driverId, title: '原会话', directoryId: 'personal', workspace: 'personal',
      revision: 5, state: 'completed' as const, updatedAt: '', messageCount: 1, hasPendingInteraction: false,
      lastPreview: '历史', approval: 'confirm' as const, pendingInteraction: null,
      messages: [{ id: 'first', role: 'assistant' as const, text: '历史', createdAt: '' }],
    }
    agents.connections.value = [{ ...createGuguConnection('available'), driverId }]
    agents.selectedSessionId.value = session.id
    agents.selectedDetail.value = session
    agents.sessions.value = [session]
    agents.draftText.value = '未发送的草稿'
    const task = agents.switchWorkspace('next')
    if (driverId === 'workbuddy') {
      await task
      expect(detail).not.toHaveBeenCalled()
      expect(agents.canSendInSelected.value).toBe(true)
      expect(agents.selectedDetail.value?.directoryId).toBe('personal')
      return
    }
    expect(agents.canSendInSelected.value).toBe(false)
    await agents.switchWorkspace('other')
    expect(detail).toHaveBeenCalledExactlyOnceWith({ action: 'workspace', id: session.id, workspace: 'next', revision: 5 })
    pending.resolve({ ...session, revision: 6, directoryId: 'next', workspace: 'next' })
    await task
    expect(agents.canSendInSelected.value).toBe(true)
    expect(agents.selectedSessionId.value).toBe(session.id)
    expect(agents.sessions.value).toMatchObject([{ id: session.id, workspace: 'next' }])
    expect(agents.selectedDetail.value).toMatchObject({ directoryId: 'next', messages: session.messages })
    expect(agents.draftText.value).toBe('未发送的草稿')
  } finally {
    scope.stop()
  }
})

it('回执在列表加载前到达时直接打开目标，后续跳转解除遮挡目标的筛选', async () => {
  const scope = effectScope()
  const row = {
    id: 'first', driverId: 'codex' as const, title: '最近会话', workspace: 'personal', state: 'idle' as const,
    updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', sessionNumber: 2147483648,
  }
  const target = { ...row, id: 'second', sessionNumber: 2147483649, driverId: 'antigravity' as const }
  const detail = vi.fn(async ({ id }: { id: string }) => ({
    ...(id === row.id ? row : target), messages: [], pendingInteraction: null, approval: 'confirm' as const,
  }))
  const agents = scope.run(() => useExternalAgents({
    ...createExternalClient(), subscribe: () => () => {}, list: async () => [row, target],
    cached: async driverId => ({ ...createGuguConnection(), driverId, state: 'unchecked' }),
    syncCatalog: async () => {}, probe: async driverId => ({ ...createGuguConnection(), driverId }), detail,
  }))!
  try {
    agents.openSessionNumber(row.sessionNumber)
    agents.openSessionNumber(target.sessionNumber)
    await agents.loadInitial()
    expect(agents.selectedSessionId.value).toBe(target.id)
    expect(detail).toHaveBeenCalledWith({ action: 'read', id: target.id })
    expect(detail).not.toHaveBeenCalledWith({ action: 'read', id: row.id })
    agents.driverFilter.value = 'antigravity'
    agents.searchQuery.value = '无匹配'
    agents.openSessionNumber(row.sessionNumber)
    expect(agents.filteredSessions.value).toContainEqual(row)
    expect(agents.selectedSessionId.value).toBe(row.id)
    expect(agents.showDetailOnNarrow.value).toBe(true)
  } finally { scope.stop() }
})

it('连接与历史仍在等待时，智能体页面已展示本地列表', async () => {
  const scope = effectScope()
  const gate = Promise.withResolvers<void>()
  const row = {
    id: 'local', driverId: 'codex' as const, title: '本地会话', workspace: 'personal', state: 'idle' as const,
    updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '',
  }
  const agents = scope.run(() => useExternalAgents({
    ...createExternalClient(),
    subscribe: () => () => {},
    list: async () => [row],
    cached: async driverId => ({ ...createGuguConnection(), driverId, state: 'unchecked' }),
    syncCatalog: async () => {},
    probe: async driverId => {
      await gate.promise
      return { ...createGuguConnection(), driverId }
    },
    detail: async () => {
      await gate.promise
      return { ...row, messages: [], pendingInteraction: null, approval: 'confirm' as const }
    },
  }))!
  const loading = agents.loadInitial()
  try {
    await vi.waitFor(() => expect(agents.initialLoading.value).toBe(false))
    expect(agents.sessions.value).toContainEqual(row)
    expect(agents.detailLoading.value).toBe(true)
    expect(agents.connections.value.find(c => c.driverId === 'codex')?.state).toBe('unchecked')
    gate.resolve()
    await loading
    await vi.waitFor(() => expect(agents.connections.value.find(c => c.driverId === 'codex')?.state).toBe('available'))
    expect(agents.connections.value.filter(c => c.state === 'unchecked')).toHaveLength(0)
  } finally { gate.resolve(); scope.stop() }
})

it.each(['codex', 'antigravity'] as const)('%s 取消或工作区已变时不保存自动批准，确认仅作用于当前会话版本', async driverId => {
  const scope = effectScope()
  const detail = vi.fn()
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail }))!
  const dialog = useConfirmDialog()
  const row = {
    id: 'one', driverId, title: '示例', workspace: 'personal', revision: 1, state: 'idle' as const,
    updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [],
    pendingInteraction: null, approval: 'confirm' as const,
  }
  try {
    agents.connections.value = [{ ...createGuguConnection('available'), driverId }]
    agents.selectedSessionId.value = row.id
    agents.selectedDetail.value = row
    for (const action of ['cancel', 'changed', 'allow']) {
      const pending = agents.toggleApproval('full')
      await vi.waitFor(() => expect(dialog.active.value?.tone).toBe('neutral'))
      if (action === 'changed') agents.selectedDetail.value = { ...row, revision: 2, workspace: 'next' }
      detail.mockResolvedValue({ ...agents.selectedDetail.value, revision: 3, approval: 'full' })
      dialog.settle(action !== 'cancel')
      await pending
      if (action !== 'allow') expect(detail).not.toHaveBeenCalled()
    }
    expect(detail).toHaveBeenCalledExactlyOnceWith({ action: 'approval', id: row.id, mode: 'full', revision: 2 })
    expect(agents.selectedDetail.value?.approval).toBe('full')
  } finally {
    dialog.cancelAll()
    scope.stop()
  }
})

it.each(['completed', 'recovered', 'unknown'] as const)('进入会话后列表与核对结果保持一致 %s', async state => {
  const scope = effectScope()
  const row = {
    id: 'one', driverId: state === 'recovered' ? 'antigravity' as const : 'codex' as const,
    title: '示例', workspace: 'personal', state: 'unknown' as const, updatedAt: '',
    messageCount: 0, hasPendingInteraction: false, lastPreview: '',
  }
  const agents = scope.run(() => useExternalAgents({
    ...createExternalClient(),
    detail: async () => ({ ...row, state, approval: 'confirm' as const, messages: [], pendingInteraction: null }),
  }))!
  try {
    agents.sessions.value = [row]
    await agents.selectSession(row.id)
    expect(agents.selectedDetail.value?.state).toBe(state)
    expect(agents.sessions.value[0]?.state).toBe(state)
  } finally {
    scope.stop()
  }
})

it.each([true, false])('WorkBuddy 删除可取消，只有未发送草稿仅移除本地绑定（草稿 %s）', async draftSession => {
  const scope = effectScope()
  const removeLocal = vi.fn().mockResolvedValue(undefined)
  const deleteSession = vi.fn().mockResolvedValue(undefined)
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), removeLocal, deleteSession }))!
  const dialog = useConfirmDialog()
  agents.sessions.value = [{
    id: 'workbuddy-test', draftSession, sessionNumber: 2147483650, driverId: 'workbuddy', title: '测试', workspace: 'personal',
    state: 'completed', updatedAt: 'now', messageCount: 1, hasPendingInteraction: false, lastPreview: '',
  }]
  try {
    for (const accepted of [false, true]) {
      const pending = agents.deleteSession('workbuddy-test')
      await vi.waitFor(() => expect(dialog.active.value?.message).toMatch(draftSession ? /草稿|draft|下書き/ : /WorkBuddy/))
      dialog.settle(accepted)
      await pending
      expect(agents.sessions.value).toHaveLength(accepted ? 0 : 1)
      expect(removeLocal).toHaveBeenCalledTimes(accepted && draftSession ? 1 : 0)
      expect(deleteSession).toHaveBeenCalledTimes(accepted && !draftSession ? 1 : 0)
    }
    if (draftSession) expect(removeLocal).toHaveBeenCalledWith('workbuddy-test', 2147483650, 'now')
    else expect(deleteSession).toHaveBeenCalledWith('workbuddy-test', false)
  } finally {
    dialog.cancelAll()
    scope.stop()
  }
})

it('额度环按当前模型组显示最少剩余量，悬停后可固定，外部点击关闭', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(() => h(ConnectionCards, {
    connections: [{
      ...createGuguConnection(), driverId: 'antigravity', displayName: 'Antigravity',
      usageState: { nextAt: 0, failed: false, expired: false, refreshing: false, usage: { type: 'quota', groups: [
        { name: 'Gemini Models', windows: [{ window_minutes: 300, remaining_percent: 90 }] },
        { name: 'Claude and GPT models', windows: [{ window_minutes: 300, remaining_percent: 55 }, { window_minutes: 10080, remaining_percent: 12 }] },
      ] } },
    }],
    selected: { id: 'one', driverId: 'antigravity', selectedModelId: 'claude-test', approval: 'confirm',
      messages: [], pendingInteraction: null, title: '示例', workspace: 'personal', state: 'idle',
      updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '' },
  })).use(i18n)
  vi.useFakeTimers()
  try {
    app.mount(host)
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    expect(trigger.getAttribute('aria-label')).toContain('12%')
    trigger.dispatchEvent(new MouseEvent('mouseenter'))
    await vi.advanceTimersByTimeAsync(210)
    expect(document.body.textContent).toContain('55%')
    trigger.click()
    trigger.dispatchEvent(new MouseEvent('mouseleave'))
    await vi.advanceTimersByTimeAsync(300)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await nextTick()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  } finally {
    app.unmount()
    host.remove()
    vi.useRealTimers()
  }
})

it.each(['workbuddy', 'antigravity'] as const)('%s 主动登录后更新连接，并阻止重复授权', async (driverId) => {
  const scope = effectScope()
  const gate = Promise.withResolvers<void>()
  const probe = vi.fn(async () => {
    await gate.promise
    return { ...createGuguConnection('available'), driverId: driverId }
  })
  const agents = scope.run(() => useExternalAgents({
    ...createExternalClient(), probe, syncCatalog: async () => {}, subscribe: () => () => {},
  }))!
  try {
    const pending = agents.probe(driverId, true, true)
    expect(agents.loggingIn.value).toBe(driverId)
    await agents.probe(driverId, true, true)
    expect(probe.mock.calls).toEqual([[driverId, true, true]])
    gate.resolve()
    await pending
    expect(agents.loggingIn.value).toBeNull()
    expect(agents.connections.value.find(c => c.driverId === driverId)?.state).toBe('available')
  } finally { gate.resolve(); scope.stop() }
})

it('只注册部分驱动时，智能体整页和新建会话入口仍可用', { timeout: 20000 }, async () => {
  vi.resetModules()
  vi.doMock('@gugu/external-agents/contracts', async (importOriginal) => {
    const contracts = await importOriginal<typeof import('@gugu/external-agents/contracts')>()
    return { ...contracts, nativeDrivers: ['codex'], nativeProviders: { codex: contracts.nativeProviders.codex } }
  })
  const host = document.createElement('div')
  let app: ReturnType<typeof createApp> | undefined
  try {
    const { default: Page } = await import('@desktop/external-agents/index.vue')
    const { createPinia } = await import('pinia')
    const { installChatRuntime } = await import('@desktop/chatRuntime')
    const pinia = createPinia()
    app = createApp(Page).use(pinia).use(i18n)
    installChatRuntime(app, pinia)
    app.mount(host)
    const { label } = await import('@desktop/external-agents/utils/locale')
    await vi.waitFor(() => expect([...host.querySelectorAll('button')].map(b => b.getAttribute('aria-label')))
      .toContain(label('新建会话')))
  } finally {
    app?.unmount()
    vi.doUnmock('@gugu/external-agents/contracts')
    vi.resetModules()
  }
})

it('没有外部智能体时连接区不占用侧栏空间', () => {
  const host = document.createElement('div')
  const app = createApp(() => h(ConnectionCards, { connections: [] })).use(i18n)
  try {
    app.mount(host)
    expect(host.childElementCount).toBe(0)
  } finally {
    app.unmount()
  }
})

it.each([
  ['workbuddy', 'WorkBuddy', /微信登录|WeChat/],
  ['antigravity', 'Antigravity', /Google/],
] as const)('%s 只有点击登录按钮才发起对应授权', async (driverId, displayName, pattern) => {
  const login = vi.fn()
  const host = document.createElement('div')
  const connection = { ...createGuguConnection('available'), driverId,
    displayName, state: 'installed' as const }
  const app = createApp(() => h(ConnectionCards, { connections: [connection], onLogin: login })).use(i18n)
  try {
    app.mount(host)
    await nextTick()
    expect(host.textContent).toContain(displayName)
    expect(host.querySelector('[aria-pressed]')).toBeNull()
    expect(login).not.toHaveBeenCalled()
    const button = [...host.querySelectorAll('button')].find(b => pattern.test(b.textContent ?? ''))
    expect(button?.disabled).toBe(false)
    button!.click()
    expect(login).toHaveBeenCalledWith(driverId)
  } finally { app.unmount() }
})

it('点击连接名打开对应设置，关闭额度展示后隐藏环', () => {
  const host = document.createElement('div')
  const settings = vi.fn()
  const conn = { ...createGuguConnection(), displayName: 'Codex', driverId: 'codex' as const, showUsage: false }
  const app = createApp(() => h(ConnectionCards, { connections: [conn], onSettings: settings })).use(i18n)
  try {
    app.mount(host)
    host.querySelector('button')!.click()
    expect(settings).toHaveBeenCalledWith('codex')
    expect(host.querySelector('button[aria-expanded]')).toBeNull()
  } finally { app.unmount() }
})

it('独立登录设置取消停用、退出和切换时不更改账号或唤起授权', async () => {
  const dialog = useConfirmDialog()
  const invoke = vi.fn(async ({ action }: { action: string }) => ({ ok: true, result: action === 'installations' ? { options: [], selected: '' } : { ...createGuguConnection(), driverId: 'antigravity', displayName: 'Antigravity' } }))
  vi.stubGlobal('guguExternalAgents', { invoke, subscribe: () => () => {} })
  const host = document.createElement('div')
  const app = createApp(() => h(AgentSettings, { initialDriver: 'antigravity' })).use(i18n)
  try {
    app.mount(host)
    const disable = local('停用', 'Disable', '無効化')
    const logout = local('退出登录', 'Sign out', 'ログアウト')
    await vi.waitFor(() => expect(host.textContent).toContain(logout))
    for (const action of [disable, logout, local('切换账号', 'Switch account', 'アカウントを切り替え')]) {
      const button = action === disable ? host.querySelector<HTMLButtonElement>('button[aria-label][aria-pressed]')
        : [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === action)
      button!.click()
      await vi.waitFor(() => expect(dialog.active.value?.title).toContain(action))
      dialog.settle(false)
      await vi.waitFor(() => expect(button!.disabled).toBe(false))
    }
    expect(invoke.mock.calls.flat()).toEqual(expect.arrayContaining([expect.objectContaining({ action: 'probe', login: false })]))
    expect(invoke.mock.calls.flat().every((c: { action: string }) => ['probe', 'usage', 'installations'].includes(c.action))).toBe(true)
  } finally {
    dialog.cancelAll()
    app.unmount()
    vi.unstubAllGlobals()
  }
})

it('DSH 未读到余额时保留钱包入口，重试后显示充值和赠金', async () => {
  const scope = effectScope()
  const usage = vi.fn().mockResolvedValueOnce({ failed: true, refreshing: false, nextAt: Date.now() + 15000 })
    .mockResolvedValue({ nextAt: Date.now() + 180000, updatedAt: Date.now(), usage: {
    type: 'balance', wallets: [
      { currency: 'CNY', balance: 5.25, bonus: false },
      { currency: 'CNY', balance: 0, bonus: true },
    ],
  } })
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), usage }))!
  agents.connections.value = [{ ...createGuguConnection('available'), driverId: 'dsh', displayName: 'DSH' }]
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(() => h(ConnectionCards, {
    connections: agents.connections.value, onRetryUsage: id => agents.refreshUsage(id, true),
  })).use(i18n)
  try {
    app.mount(host)
    await agents.refreshUsage('dsh')
    host.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click()
    await nextTick()
    const retry = document.body.querySelector<HTMLButtonElement>('[role="status"] button')
    expect(retry).not.toBeNull()
    retry!.click()
    await vi.waitFor(() => expect(document.body.textContent).toContain('5.25'))
    expect(document.body.textContent).toContain('0.00')
    expect(usage).toHaveBeenLastCalledWith('dsh', true)
  } finally {
    app.unmount()
    host.remove()
    scope.stop()
  }
})

it('创建时把模型写入新会话，展示服务确认的模型且不提前发送消息', async () => {
  const scope = effectScope()
  const detail = vi.fn().mockImplementation(async ({ id, model }: { id: string; model?: string }) => ({
    id, driverId: 'dsh', messages: [], selectedModelId: model, revision: model ? 2 : 1,
  }))
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail }))!
  try {
    await agents.createSession({ driverId: 'dsh', workspace: 'personal' }, false, 'fast')
    expect(detail).toHaveBeenCalledTimes(2)
    expect(detail).toHaveBeenLastCalledWith({ action: 'model', id: detail.mock.calls[0]![0].id, model: 'fast' })
    expect(agents.selectedDetail.value).toMatchObject({ selectedModelId: 'fast', revision: 2 })
  } finally {
    scope.stop()
  }
})

it('新建弹层忽略前一智能体迟到的目录，所有智能体统一单步创建并立即关闭', async () => {
  const { default: Modal } = await import('@desktop/external-agents/components/NewSessionModal.vue')
  const slow = Promise.withResolvers<{ id: string; label: string }[]>()
  const listModels = vi.fn().mockReturnValueOnce(slow.promise).mockResolvedValue([])
  const create = vi.fn().mockResolvedValue({ id: 'one', models: [{ id: 'fast', label: 'Fast' }] })
  const applyModel = vi.fn()
  const onClose = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(() => h(Modal, {
    show: true, listModels, create, applyModel, onClose,
    connections: (['codex', 'workbuddy'] as const).map(driverId => ({
      ...createGuguConnection('available'), driverId, displayName: driverId,
    })),
  })).use(i18n)
  try {
    app.mount(host)
    await vi.waitFor(() => expect(host.querySelector('[role=radiogroup]')?.querySelectorAll('[role=radio]')).toHaveLength(2))
    host.querySelectorAll<HTMLButtonElement>('[role=radio]')[1]!.click()
    await nextTick()
    slow.resolve([{ id: 'old', label: 'Old' }])
    await nextTick()
    const trigger = () => [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].at(-1)!
    const submit = () => [...host.querySelectorAll('button')].at(-1)!.click()
    expect(trigger().disabled).toBe(true)
    expect(create).not.toHaveBeenCalled()
    submit()
    await nextTick()
    expect(create).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(applyModel).not.toHaveBeenCalled()
  } finally {
    app.unmount()
    host.remove()
  }
})

it('新建 DSH 会话按来源展示同名模型，提交保留选中来源的完整 ID', async () => {
  const { default: Modal } = await import('@desktop/external-agents/components/NewSessionModal.vue')
  const create = vi.fn().mockResolvedValue(null)
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(() => h(Modal, {
    show: true, create, applyModel: vi.fn(),
    listModels: async () => ['API', 'Account'].map(group => ({
      group, name: 'Flash', label: group + ' · Flash', id: group + '/flash',
    })),
    connections: [{ ...createGuguConnection('available'), driverId: 'dsh', displayName: 'DSH', lastApproval: 'auto' }],
  })).use(i18n)
  try {
    app.mount(host)
    await vi.waitFor(() => {
      const trigger = [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].at(-1)!
      expect(trigger.disabled).toBe(false)
      trigger.click()
    })
    await nextTick()
    const choices = [...document.body.querySelectorAll('button')].filter(b => b.textContent?.trim() === 'Flash')
    expect(choices).toHaveLength(2)
    expect(choices[0]!.previousElementSibling?.textContent).toBe('API')
    expect(choices[1]!.previousElementSibling?.textContent).toBe('Account')
    choices[1]!.click()
    await nextTick()
    ;[...host.querySelectorAll('button')].at(-1)!.click()
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ driverId: 'dsh', approval: 'auto' }), 'Account/flash')
  } finally {
    app.unmount()
    host.remove()
  }
})

it('新建模型选项折叠推理档位，保留可提交的模型 ID 和独立型号', async () => {
  const { modelChoices } = await import('@desktop/external-agents/utils/modelGroups')
  const options = modelChoices([
    { id: 'demo-high', label: 'Demo (High)', family: 'demo', variant: 'high' },
    { id: 'demo-medium', label: 'Demo (Medium)', family: 'demo', variant: 'medium' },
    { id: 'demo-low', label: 'Demo (Low)', family: 'demo', variant: 'low' },
    { id: 'other-neon', label: 'Other (Neon)' },
    { id: 'other', label: 'Other (Carbon)' },
  ])
  expect(options.map(m => [m.id, m.label])).toEqual([
    ['demo-medium', 'Demo'], ['other-neon', 'Other (Neon)'], ['other', 'Other (Carbon)'],
  ])
})

it('未安装时允许选择入口，取消不探测，选定后只刷新目标且不启动微信登录', async () => {
  const scope = effectScope()
  const locate = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const conn = { ...createGuguConnection('available'), displayName: 'WorkBuddy', driverId: 'workbuddy' as const }
  const probe = vi.fn().mockResolvedValue({ ...conn, state: 'installed' })
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), subscribe: () => () => {}, locate, probe }))!
  agents.connections.value = [{ ...conn, state: 'not_installed' }]
  try {
    await agents.locate('workbuddy')
    expect(locate).toHaveBeenCalledWith('workbuddy')
    await vi.waitFor(() => expect(agents.locating.value).toBe(false))
    expect(probe).not.toHaveBeenCalled()
    await agents.locate('workbuddy')
    await vi.waitFor(() => expect(agents.connections.value[0]?.state).toBe('installed'))
    expect(probe).toHaveBeenCalledExactlyOnceWith('workbuddy', true)
  } finally {
    scope.stop()
  }
})

it('推理切换在保存期间保留新档位，失败后恢复服务器值', async () => {
    const scope = effectScope()
    const session = {
      id: 'session', driverId: 'codex' as const, title: '示例', workspace: 'personal', directoryId: 'personal',
      revision: 2, state: 'running' as const, selectedModelId: 'model', effort: 'low', updatedAt: '', messageCount: 0, hasPendingInteraction: false,
      lastPreview: '', approval: 'auto' as const, pendingInteraction: null, messages: [],
    }
    const pending = Promise.withResolvers<never>()
    const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail: () => pending.promise }))!
    try {
      agents.connections.value = [{ ...createGuguConnection('available'), driverId: 'codex' }]
      agents.selectedSessionId.value = session.id
      agents.selectedDetail.value = session
      const saving = agents.selectModel('model', 'high')
      expect(agents.displayedDetail.value?.effort).toBe('high')
      expect(agents.selectedDetail.value?.effort).toBe('low')
      pending.reject(new Error('保存失败'))
      await saving
      expect(agents.displayedDetail.value?.effort).toBe('low')
    } finally { scope.stop() }
})

it.each(['recorded', 'running', 'waiting', 'stopping', 'unknown'] as const)(
  '外部会话 %s 忙碌时只能排队，停止中或结果未知时禁止发送，均禁止切换工作区',
  async state => {
    const scope = effectScope()
    const session = {
      id: 'session', driverId: 'codex' as const, title: '示例', workspace: 'personal', directoryId: 'personal',
      revision: 2, state, updatedAt: '', messageCount: 0, hasPendingInteraction: false,
      lastPreview: '', approval: 'auto' as const, pendingInteraction: null, messages: [],
    }
    const detail = vi.fn().mockResolvedValue(session)
    const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail }))!
    try {
      agents.connections.value = [{ ...createGuguConnection('available'), driverId: 'codex' }]
      agents.selectedSessionId.value = session.id
      agents.selectedDetail.value = session
      expect(agents.canConfigureSelected.value).toBe(state !== 'unknown')
      const canQueue = state !== 'unknown' && state !== 'stopping'
      expect(await agents.sendCurrentMessage([], '草稿', [])).toBe(canQueue)
      if (canQueue) {
        expect(detail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
          action: 'send', enqueue: true, id: session.id, text: '草稿',
        }))
        detail.mockClear()
      }
      await agents.switchWorkspace('other')
      expect(detail).not.toHaveBeenCalled()
      await agents.selectModel('next', 'high')
      await agents.toggleApproval()
      if (state === 'unknown') expect(detail).not.toHaveBeenCalled()
      else {
        expect(detail).toHaveBeenCalledWith({ action: 'model', id: session.id, model: 'next', effort: 'high' })
        expect(detail).toHaveBeenCalledWith({ action: 'approval', id: session.id, mode: 'confirm', revision: 2 })
      }
    } finally { scope.stop() }
  },
)

it('额度按服务返回的时间刷新，隐藏期间暂停，恢复后只查询支持额度的连接', async () => {
  vi.useFakeTimers()
  const scope = effectScope()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  const usage = vi.fn(async () => ({
    nextAt: Date.now() + 15000, failed: true, expired: false, refreshing: false,
  }))
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), usage }))!
  try {
    agents.connections.value = [
      { ...createGuguConnection('available'), driverId: 'workbuddy' },
      { ...createGuguConnection('available'), driverId: 'antigravity' },
    ]
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(14999)
    expect(usage).toHaveBeenCalledExactlyOnceWith('antigravity', false)
    await vi.advanceTimersByTimeAsync(1)
    expect(usage).toHaveBeenCalledTimes(2)
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(300000)
    expect(usage).toHaveBeenCalledTimes(2)
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(usage).toHaveBeenCalledTimes(3)
  } finally {
    scope.stop()
    hidden.mockRestore()
    vi.useRealTimers()
  }
})

it.each([
  ['available', false], ['installed', false], ['needs_login', false],
  ['not_installed', false], ['incompatible', false], ['error', false], ['available', true],
] as const)('客户端状态 %s、自选位置 %s 时可查看来源并手动选择程序', async (state, customLocation) => {
  const result = { ...createGuguConnection(), driverId: 'codex', displayName: 'Codex', state, customLocation }
  const invoke = vi.fn(async ({ action }: { action: string }) => ({ ok: true, result: action === 'probe' ? result
    : action === 'installations' ? { options: [], selected: '', current: 'example-cli' } : undefined }))
  vi.stubGlobal('guguExternalAgents', { invoke, subscribe: () => () => {} })
  const host = document.createElement('div')
  const app = createApp(() => h(AgentSettings)).use(i18n)
  try {
    app.mount(host)
    await vi.waitFor(() => expect(host.querySelector('[aria-label="MCP"]')).not.toBeNull())
    const choose = [...host.querySelectorAll('button')].find(button =>
      button.textContent?.trim() === local('选择程序', 'Choose app', 'アプリを選択'))
    expect(host.textContent).toContain('example-cli')
    expect(invoke).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'locate' }))
    choose!.click()
    expect(invoke).toHaveBeenCalledWith({ action: 'locate', driverId: 'codex' })
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})

it('额度详情区分积分和重置券，停用窗口不参与百分比，倒计时到期后停止', async () => {
  vi.useFakeTimers()
  const host = document.createElement('div')
  const state = { nextAt: 0, failed: false, expired: false, refreshing: false, usage: {
    type: 'quota' as const, credits: { balance: '0.00' }, reset_credits: 2, groups: [{ name: 'Codex', windows: [
      { window_minutes: 300, remaining_percent: 70, reset_at: new Date(Date.now() + 2000).toISOString() },
      { window_minutes: 10080, remaining_percent: 12, disabled: true },
    ] }],
  } }
  const app = createApp(() => h(HarnessUsageIndicator, { inline: true, state, wallet: false, name: 'Codex' })).use(i18n)
  try {
    app.mount(host)
    expect(host.textContent).toContain('70%')
    expect(host.textContent).not.toContain('12%')
    expect(host.textContent).toContain(local('已停用', 'Disabled', '無効'))
    expect(host.textContent).toContain(local('额外积分', 'Credits', 'クレジット') + '0.00')
    expect(host.textContent).toContain(local('可用重置券', 'Available resets', 'リセット可能回数') + '2')
    const countdown = host.querySelector('small')!.textContent
    await vi.advanceTimersByTimeAsync(1000)
    expect(host.querySelector('small')!.textContent).not.toBe(countdown)
    await vi.advanceTimersByTimeAsync(1000)
    expect(host.textContent).toContain(local('已到重置时间', 'Reset due', 'リセット時刻に到達'))
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    app.unmount()
    vi.useRealTimers()
  }
})
