import { createPinia } from 'pinia'
import { createApp, h, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { encodeAgentChatSse } from '@gugu/agent/chat-sse'
import { agentApi } from '@/services/api'
import { webChatSessionAccess } from '@web/chat/sessionAccess'
import { useLiveStore } from '@/stores/live'
import { useChatSession } from '@/components/common/chat/sessions/useChatSession'

import { sidebarPhase, sidebarPhaseKey } from '@/components/common/chat/sessions/sessionLifecycle'
import RunningWaveText from '@/components/common/chat/sessions/RunningWaveText.vue'
import type { ChatSession } from '@/components/common/chat/chatTypes'

it('桌面忽略 Web 会话通知，并在旧流结束后根据平台通知补读 IM 消息', async () => {
  let notify: ((id?: number) => void) | undefined
  let closeOldStream!: () => void
  const oldStream = new ReadableStream<Uint8Array>({
    start(controller) { closeOldStream = () => controller.close() },
  })
  const resumedStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(encodeAgentChatSse({ type: 'done', run_id: 'active-run' })))
      controller.close()
    },
  })
  const observedMessages: string[][] = []
  const resume = vi.fn().mockReturnValueOnce(oldStream).mockImplementationOnce(() => {
    observedMessages.push(chat.messages.value.filter(message => message.role === 'user').map(message => message.text))
    return resumedStream
  })
  const readRunState = vi.fn(async () => ({ active: true, runId: 'active-run' }))
  const listSessions = vi.fn(async () => [])
  const readHistory = async () => ({
    messages: readRunState.mock.calls.length
      ? [{ id: 17, role: 'user', content: '合成 IM 消息', createdAt: '2026-01-01T00:00:00Z', runId: 'active-run' }]
      : [],
    active: false,
  })
  const noOp = () => {}
  const noOpAsync = async () => {}
  let chat!: ReturnType<typeof useChatSession>
  const pinia = createPinia()
  const app = createApp({
    setup() {
      chat = useChatSession({
        composerRef: ref(null), messageListRef: ref(null), pendingAtt: ref([]),
        refreshAfterTools: noOpAsync, playIncomingMessageSfx: noOp,
        onSyncSmallH: noOp,
        sessionAccess: {
          readHistory, readRunState, deleteSession: noOpAsync, renameSession: noOpAsync,
          listSessions, readPendingQueue: async () => ({ items: [] }),
          subscribeRunChanges(listener) { notify = listener; return () => { notify = undefined } },
          queue: { replace: noOpAsync, patch: noOpAsync, claim: async () => ({ claim_token: null }), release: noOpAsync },
          run: {
            readHistory, readState: async () => ({ status: 'running', runId: 'active-run' }),
            createSession: async () => ({ id: 42 }),
            cancel: async () => ({ outcome: 'already_completed' }),
            send: () => { throw new Error('续看不应创建新运行') },
            resume,
          },
        },
      })
      return () => null
    },
  }).use(pinia)
  app.mount(document.createElement('div'))
  try {
    await chat.loadSession(42)
    const live = useLiveStore(pinia)
    live.agentRunEvent = { protocol_version: 'live-event-v1', type: 'agent.run.changed',
      event_id: 'synthetic-web-event', session_id: 42, run_id: 'web-run', status: 'running',
      created_at: '2026-01-01T00:00:00Z', _t: 1 }
    await nextTick()
    expect(resume).not.toHaveBeenCalled()
    expect(listSessions).not.toHaveBeenCalled()
    let finish!: () => void
    listSessions.mockImplementationOnce(() => new Promise<never[]>(resolve => { finish = () => resolve([]) }))
    const requests = [chat.fetchSessions(), chat.fetchSessions(), chat.fetchSessions()]
    expect(listSessions).toHaveBeenCalledOnce()
    finish()
    await Promise.all(requests)
    expect(listSessions).toHaveBeenCalledTimes(2)
    expect(chat.sessionsLoading.value).toBe(false)
    listSessions.mockClear()
    const observing = chat.resumeStream(42, 'active-run')
    notify?.(42)
    await vi.waitFor(() => expect(listSessions).toHaveBeenCalledOnce())
    expect(resume).toHaveBeenCalledOnce()
    expect(readRunState).not.toHaveBeenCalled()

    closeOldStream()
    await observing
    await vi.waitFor(() => expect(readRunState).toHaveBeenCalledExactlyOnceWith(42))
    await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(2))
    expect(observedMessages).toEqual([['合成 IM 消息']])
    expect(resume).toHaveBeenLastCalledWith(42, 'active-run', expect.any(AbortSignal))
  } finally {
    app.unmount()
  }
})

it.each(['回复通知', '窗口聚焦', '结束事件丢失'])('桌面流未关闭时通过%s核对终态并补读消息，不取消任务', async source => {
  vi.useFakeTimers()
  let notify: ((id: number, changed: undefined, reply: string) => void) | undefined
  let finished = false
  const readState = vi.fn(async () => ({ status: finished ? 'idle' : 'running', runId: 'run' }))
  const readHistory = async () => ({
    messages: finished ? [{ id: 19, role: 'assistant', content: '测试完成', createdAt: '2026-01-01T00:00:00Z', runId: 'run' }] : [],
    active: false,
  })
  const cancel = vi.fn(async () => ({ outcome: 'already_completed' as const }))
  const noop = async () => {}
  let chat!: ReturnType<typeof useChatSession>
  const app = createApp({
    setup() {
      chat = useChatSession({
        composerRef: ref(null), messageListRef: ref(null), pendingAtt: ref([]),
        refreshAfterTools: noop, playIncomingMessageSfx: noop, onSyncSmallH: noop,
        sessionAccess: {
          readHistory, readRunState: async () => ({ active: !finished }), deleteSession: noop, renameSession: noop,
          listSessions: async () => [], readPendingQueue: async () => ({ items: [] }),
          subscribeRunChanges(listener) { notify = listener; return () => { notify = undefined } },
          queue: { replace: noop, patch: noop, claim: async () => ({ claim_token: null }), release: noop },
          run: {
            readHistory, readState, cancel, createSession: async () => ({ id: 42 }),
            send: () => { throw new Error('不得重复派发') },
            resume: (_id, _run, signal) => new ReadableStream<Uint8Array>({
              start(controller) { signal.addEventListener('abort', () => controller.close()) },
            }),
          },
        },
      })
      return () => null
    },
  }).use(createPinia())
  app.mount(document.createElement('div'))
  try {
    await chat.loadSession(42)
    const observing = chat.resumeStream(42, 'run')
    await nextTick()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(chat.streaming.value).toBe(true)
    readState.mockResolvedValueOnce({ status: 'unknown', runId: 'run' })
    await vi.advanceTimersByTimeAsync(12_000)
    expect(chat.streaming.value).toBe(true)
    finished = true
    if (source === '回复通知') notify?.(42, undefined, 'run')
    if (source === '窗口聚焦') window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(source === '结束事件丢失' ? 12_500 : 500)
    expect(chat.streaming.value).toBe(false)
    await observing
    expect(chat.messages.value.map(message => message.text)).toContain('测试完成')
    expect(cancel).not.toHaveBeenCalled()
    readState.mockClear()
    await vi.advanceTimersByTimeAsync(24_000)
    expect(readState).not.toHaveBeenCalled()
  } finally {
    app.unmount()
    vi.useRealTimers()
  }
})

it('Web 接入会话接口后仍补读历史并续接实时运行', async () => {
  const readMessages = vi.spyOn(agentApi, 'getMessages').mockResolvedValue({
    messages: [],
    active: false,
  })
  const listSessions = vi.fn(async () => [])
  const resume = vi.fn(async () => new Response(encodeAgentChatSse({ type: 'done', run_id: 'web-run' })))
  const noOp = () => {}
  const noOpAsync = async () => {}
  const pinia = createPinia()
  let chat!: ReturnType<typeof useChatSession>
  const app = createApp({
    setup() {
      chat = useChatSession({
        composerRef: ref(null), messageListRef: ref(null), pendingAtt: ref([]),
        refreshAfterTools: noOpAsync, playIncomingMessageSfx: noOp,
        onSyncSmallH: noOp,
        sessionAccess: { ...webChatSessionAccess, listSessions },
        httpStream: { resume, send: async () => { throw new Error('续接不应发送新消息') } },
      })
      return () => null
    },
  }).use(pinia)
  app.mount(document.createElement('div'))
  try {
    await chat.loadSession(42)
    expect(readMessages).toHaveBeenCalledWith(42, { restoreInteractions: true })
    readMessages.mockResolvedValue({
      messages: [{ id: 17, role: 'user', content: '合成 Web 消息', runId: 'web-run', createdAt: '2026-01-01T00:00:00Z' }],
      pagination: { newestId: 17 },
    })

    useLiveStore(pinia).agentRunEvent = {
      protocol_version: 'live-event-v1', type: 'agent.run.changed', event_id: 'synthetic-web-event',
      session_id: 42, run_id: 'web-run', status: 'running', created_at: '2026-01-01T00:00:00Z', _t: 1,
    }

    await vi.waitFor(() => expect(resume).toHaveBeenCalledExactlyOnceWith(42, 'web-run', expect.any(AbortSignal)))
    expect(readMessages).toHaveBeenCalledWith(42, { afterId: 0, limit: 200 })
    expect(chat.messages.value.some(message => message.role === 'user' && message.text === '合成 Web 消息')).toBe(true)
    expect(listSessions).toHaveBeenCalled()
    await vi.waitFor(() => expect(chat.streaming.value).toBe(false))
  } finally {
    app.unmount()
    readMessages.mockRestore()
  }
})

it('上翻立即取消待执行的贴底，回到底部后恢复跟随', async () => {
  const el = document.createElement('div')
  Object.defineProperties(el, { scrollHeight: { value: 1000 }, clientHeight: { value: 400 } })
  el.scrollTop = 600
  const scrollToBottom = vi.fn()
  const cancelScroll = vi.fn()
  const list = { el, scrollToBottom, cancelScroll, getVirtualRangeStart: () => 12 }
  const chatList: Parameters<typeof useChatSession>[0]['messageListRef'] = ref(null)
  let chat!: ReturnType<typeof useChatSession>
  const app = createApp({
    setup() {
      chat = useChatSession({
        composerRef: ref(null), messageListRef: chatList, pendingAtt: ref([]),
        refreshAfterTools: async () => {}, playIncomingMessageSfx: () => {},
        onSyncSmallH: () => {},
      })
      return () => null
    },
  }).use(createPinia())
  app.mount(document.createElement('div'))
  try {
    // 按正常组件 ref 绑定的时序挂载滚动容器，确保监听已装配。
    chatList.value = list as unknown as NonNullable<typeof chatList.value>
    await nextTick()
    const pending = chat.scrollBottom()
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -20 }))
    await pending
    expect(cancelScroll).toHaveBeenCalledOnce()
    expect(scrollToBottom).not.toHaveBeenCalled()

    el.scrollTop = 580
    el.dispatchEvent(new Event('scroll'))
    await chat.scrollBottom()
    expect(scrollToBottom).not.toHaveBeenCalled()

    el.scrollTop = 600
    el.dispatchEvent(new Event('scroll'))
    await chat.scrollBottom()
    expect(scrollToBottom).toHaveBeenCalledOnce()
  } finally {
    app.unmount()
  }
})


it('切换会话时隔离附件草稿，迟到的上传归回原会话', () => {
  const pendingAtt = ref<import('@/components/common/chat/chatTypes').ChatFile[]>([])
  let chat!: ReturnType<typeof useChatSession>
  const app = createApp({
    setup() {
      chat = useChatSession({
        composerRef: ref(null), messageListRef: ref(null), pendingAtt,
        refreshAfterTools: async () => {}, playIncomingMessageSfx: () => {}, onSyncSmallH: () => {},
      })
      return () => null
    },
  }).use(createPinia())
  app.mount(document.createElement('div'))
  try {
    chat.sessionId.value = 801
    pendingAtt.value = [{ attach_id: 'first' }]
    const upload = chat.captureDraftAttachmentTarget()
    chat.sessionId.value = 802
    expect(pendingAtt.value).toEqual([])
    expect(upload.append({ attach_id: 'late' })).toBe(true)
    expect(pendingAtt.value).toEqual([])
    pendingAtt.value = [{ attach_id: 'second' }]
    chat.sessionId.value = 801
    expect(pendingAtt.value.map(file => file.attach_id)).toEqual(['first', 'late'])
    chat.sessionId.value = 802
    expect(pendingAtt.value.map(file => file.attach_id)).toEqual(['second'])
  } finally {
    app.unmount()
    localStorage.removeItem('gugu-chat-drafts')
  }
})

it.each(['choice', 'question', 'confirm'])('%s 卡片过期时补读阶段并停止两个列表的标题动画', async kind => {
  const noOp = () => {}
  const noOpAsync = async () => {}
  const readHistory = async () => ({ messages: [], active: false })
  const session: ChatSession = { id: 42, title: '合成会话', executionPhase: 'running', isRunning: true }
  const listSessions = vi.fn(async () => [{ ...session }])
  const syncParentPhase = vi.fn()
  let chat!: ReturnType<typeof useChatSession>
  const host = document.createElement('div')
  const app = createApp({
    setup() {
      chat = useChatSession({
        composerRef: ref(null), messageListRef: ref(null), pendingAtt: ref([]),
        refreshAfterTools: noOpAsync, playIncomingMessageSfx: noOp, onSyncSmallH: noOp,
        sessionAccess: {
          listSessions, readHistory, readRunState: async () => ({ active: false }),
          deleteSession: noOpAsync, renameSession: noOpAsync, readPendingQueue: async () => ({ items: [] }),
          queue: { replace: noOpAsync, patch: noOpAsync, claim: async () => ({ claim_token: null }), release: noOpAsync },
          run: {
            readHistory, readState: async () => ({ status: 'idle' }), createSession: async () => ({ id: 42 }),
            cancel: async () => ({ outcome: 'already_completed' }),
            send: () => { throw new Error('过期刷新不应发送消息') },
            resume: () => { throw new Error('过期刷新不应续接运行') },
          },
        },
      })
      return () => {
        const row = chat.sessions.value[0]
        return row ? h(RunningWaveText, { text: row.title, running: sidebarPhase(row) === 'running' }) : null
      }
    },
  }).use(createPinia()).provide(sidebarPhaseKey, syncParentPhase)
  app.mount(host)
  try {
    await chat.loadSession(42)
    await chat.fetchSessions()
    await nextTick()
    expect(host.querySelector('.running-wave-character')).not.toBeNull()
    chat.messages.value.push({
      id: 1, role: 'interaction', time: '', text: '',
      interaction: { promptId: 1, kind, title: '合成交互', body: '', options: [] },
    })
    await nextTick()
    session.executionPhase = 'idle'
    session.isRunning = false
    const card = chat.messages.value[0]!.interaction!
    // 模拟真实卡片到期时的状态更新，此时尚未收到结算事件。
    card.expired = card.resolved = true
    await vi.waitFor(() => expect(syncParentPhase).toHaveBeenCalledWith(42, 'idle'))
    expect(listSessions).toHaveBeenCalledTimes(2)
    expect(chat.sessions.value[0]).toMatchObject({ executionPhase: 'idle', isRunning: false })
    expect(host.querySelector('.running-wave-character')).toBeNull()
    expect(host.textContent).toBe(session.title)
  } finally { app.unmount() }
})

it.each(['滚轮', '滚动条'])('缓存回显后用%s上翻，迟到的 Web 历史不能拉回底部，下个会话仍正常贴底', async input => {
  const history = { messages: [{ id: 17, role: 'user', content: '合成消息', createdAt: '2026-01-01T00:00:00Z' }], active: false }
  const read = vi.spyOn(agentApi, 'getMessages').mockResolvedValue(history)
  const el = document.createElement('div')
  Object.defineProperties(el, { scrollHeight: { value: 1000 }, clientHeight: { value: 400 } })
  const list = {
    el, scrollToBottom: () => { el.scrollTop = 600 }, cancelScroll: vi.fn(),
    captureScrollAnchor: () => null, getVirtualRangeStart: () => 12,
  }
  const chatList: Parameters<typeof useChatSession>[0]['messageListRef'] = ref(null)
  let chat!: ReturnType<typeof useChatSession>
  const app = createApp({
    setup() {
      chat = useChatSession({
        composerRef: ref(null), messageListRef: chatList, pendingAtt: ref([]),
        refreshAfterTools: async () => {}, playIncomingMessageSfx: () => {}, onSyncSmallH: () => {},
        sessionAccess: { ...webChatSessionAccess, listSessions: async () => [] },
      })
      return () => null
    },
  }).use(createPinia())
  app.mount(document.createElement('div'))
  try {
    chatList.value = list as unknown as NonNullable<typeof chatList.value>
    await chat.loadSession(42)
    await chat.loadSession(43)
    let finish!: () => void
    read.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(history) }))
    const pending = chat.loadSession(42)
    await nextTick()
    await nextTick()
    expect(chat.sessionSettling.value).toBe(true)
    expect(chat.messages.value[0]?.text).toBe('合成消息')
    el.dispatchEvent(new Event('scroll'))
    if (input === '滚轮') el.dispatchEvent(new WheelEvent('wheel', { deltaY: -20 }))
    el.scrollTop = 380
    el.dispatchEvent(new Event('scroll'))
    finish()
    await pending
    expect(el.scrollTop).toBe(380)
    await chat.loadSession(44)
    expect(el.scrollTop).toBe(600)
  } finally {
    app.unmount()
    read.mockRestore()
  }
})
