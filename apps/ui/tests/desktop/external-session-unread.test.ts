// @vitest-environment jsdom
import { createApp, effectScope, h, nextTick, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import SessionListPane from '@desktop/external-agents/components/SessionListPane.vue'
import { createExternalClient } from '@desktop/external-agents/client'
import { useExternalAgents } from '@desktop/external-agents/composables/useExternalAgents'
import type { ExternalSessionSummary } from '@desktop/external-agents/types'

vi.mock('@desktop/shell/agent-session-transport', async importOriginal => ({
  ...await importOriginal<typeof import('@desktop/shell/agent-session-transport')>(),
  requestDesktopAgentSessions: vi.fn(async () => ({ messages: [], interactions: [], active: false, session: {} })),
  subscribeDesktopAgentRunChanges: () => () => {},
}))

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  scopes.forEach(scope => scope.stop())
  scopes.length = 0
})

function guguSummary(overrides: Partial<ExternalSessionSummary> = {}): ExternalSessionSummary {
  return {
    id: 'gugu:1',
    driverId: 'gugu',
    sessionNumber: 1,
    title: '咕咕会话',
    workspace: '',
    state: 'completed',
    updatedAt: '2026-12-28T10:00:00.000Z',
    messageCount: 2,
    hasPendingInteraction: false,
    lastPreview: '',
    lastAssistantId: 10,
    ...overrides,
  }
}

function openAgents(pageActive = ref(true)) {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useExternalAgents({
    ...createExternalClient(), list: async () => [], subscribe: undefined,
  }, false, pageActive))!
}

it('切走智能体页后保留选择，后台回复在重新进入时才标为已读', async () => {
  const active = ref(true)
  const agents = openAgents(active)
  agents.sessions.value = [guguSummary()]
  await agents.selectSession('gugu:1')
  active.value = false
  await nextTick()
  agents.sessions.value = [guguSummary({ lastAssistantId: 12 })]
  await nextTick()
  expect(agents.sessionBadges.value['gugu:1']).toBe('unread')
  active.value = true
  await nextTick()
  expect(agents.selectedSessionId.value).toBe('gugu:1')
  expect(agents.sessionBadges.value['gugu:1']).toBeUndefined()
})

it('内置咕咕会话后台收到新助手回复时标记未读，选中后清除', async () => {
  const agents = openAgents()
  agents.sessions.value = [guguSummary()]
  await nextTick()
  expect(agents.sessionBadges.value['gugu:1']).toBeUndefined()

  agents.sessions.value = [guguSummary({ lastAssistantId: 11 })]
  await nextTick()
  expect(agents.sessionBadges.value['gugu:1']).toBe('unread')

  await agents.selectSession('gugu:1')
  await nextTick()
  expect(agents.sessionBadges.value['gugu:1']).toBeUndefined()
})

it('复用 GuguChat 规则，IM 来源会话与外部驱动会话不显示未读', async () => {
  const agents = openAgents()
  agents.sessions.value = [
    guguSummary({ guguSource: 'qq', lastAssistantId: 11 }),
    {
      id: 'codex:1', driverId: 'codex', title: '外部会话', workspace: '', state: 'completed',
      updatedAt: '2026-12-28T10:00:00.000Z', messageCount: 1, hasPendingInteraction: false, lastPreview: '',
    },
  ]
  await nextTick()
  expect(agents.sessionBadges.value).toEqual({})
})

it.each(['gugu', 'codex', 'dsh', 'workbuddy', 'antigravity'] as const)(
  '%s 未读圆点不遮挡等待确认，打开会话保留提醒，恢复运行后清除',
  async driverId => {
    const session = ref(guguSummary({ id: driverId + ':1', driverId, state: 'waiting', hasPendingInteraction: true }))
    const selected = ref(false)
    const host = document.createElement('div')
    const app = createApp(() => h(SessionListPane, {
      sessions: [session.value], searchQuery: '',
      selectedSessionId: selected.value ? session.value.id : null,
      sessionBadges: selected.value ? {} : { [session.value.id]: 'unread' as const },
    })).use(i18n)
    const waiting = i18n.global.t('chatUi.sessionWaitingConfirmation')
    try {
      app.mount(host)
      expect(host.textContent).toContain(waiting)
      expect([...host.querySelectorAll('[role="status"]')].map(el => el.getAttribute('aria-label')))
        .toContain(i18n.global.t('chatUi.sessionUnread'))
      selected.value = true
      await nextTick()
      expect(host.textContent).toContain(waiting)
      session.value = { ...session.value, state: 'running', hasPendingInteraction: false }
      await nextTick()
      expect(host.textContent).not.toContain(waiting)
    } finally { app.unmount() }
  },
)

it('批量空会话通知合并刷新，较早请求迟到时不覆盖完整列表', async () => {
  const scope = effectScope()
  scopes.push(scope)
  let notify!: (id: string) => void
  const rows = (['codex', 'workbuddy', 'dsh', 'antigravity'] as const).map((driverId, i) =>
    guguSummary({ driverId, id: driverId, sessionNumber: i + 100, messageCount: 0, state: 'idle' }))
  const first = Promise.withResolvers<ExternalSessionSummary[]>()
  const list = vi.fn(async () => rows).mockReturnValueOnce(first.promise)
  vi.useFakeTimers()
  try {
    const agents = scope.run(() => useExternalAgents({
      ...createExternalClient(), list, subscribe(callback) { notify = callback; return () => {} },
    }))!
    agents.sessions.value = [guguSummary()]
    agents.selectedSessionId.value = 'gugu:1'
    notify(rows[0]!.id)
    await vi.advanceTimersByTimeAsync(100)
    for (const row of rows.slice(1)) notify(row.id)
    await vi.advanceTimersByTimeAsync(100)
    expect(list).toHaveBeenCalledTimes(2)
    first.resolve(rows.slice(0, 1))
    await vi.advanceTimersByTimeAsync(1)
    expect(agents.filteredSessions.value.map(row => row.id).sort()).toEqual(['gugu:1', ...rows.map(row => row.id)].sort())
    expect(agents.selectedSessionId.value).toBe('gugu:1')
  } finally {
    vi.useRealTimers()
  }
})
