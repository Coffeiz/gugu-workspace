// @vitest-environment jsdom
import { createPinia } from 'pinia'
import { nativeDrivers } from '@gugu/external-agents/contracts'
import { projectAccessKey } from '@/api/projects'
import { desktopProjectAccess } from '@desktop/projects/access'
import { mindAccessKey } from '@/services/mindAccess'
import { desktopMindAccess } from '@desktop/mind/access'
import { createApp, h, nextTick, reactive, effectScope, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { toolLabelLocale, toolNames } from '@gugu/agent/sessions/tool-labels'
import { getLocale, i18n } from '@/i18n'
import { installEnterDirective } from '@/directives/enter'
import { planChatWorkSummaries } from '@/components/common/chat/messages/tools/turnSummary'
import { projectChatRows, toolActivityLabel } from '@/components/common/chat/messages/tools/toolActivity'
import { externalChatMessages, externalChatRows } from '@desktop/external-agents/utils/externalChatRows'
import { label as externalLabel, local as externalLocal } from '@desktop/external-agents/utils/locale'
import { createBottomFollow } from '@/components/common/chat/messages/bottomFollow'
import ExternalReply from '@desktop/external-agents/components/ExternalReply.vue'
import type { ExternalMessage } from '@desktop/external-agents/types'

it('外部回复按字素分批淡入，收尾显示完整 Markdown，历史消息不重播', async () => {
  const message = reactive<ExternalMessage>({
    id: 'first', role: 'assistant', text: '👩‍💻正在整理项目文件', createdAt: '', streaming: true,
  })
  const host = document.createElement('div')
  const app = createApp(() => h(ExternalReply, { message, hasFollowingMessage: false, revealOnArrival: true })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
  const animate = vi.fn()
  Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    app.mount(host)
    expect(host.textContent?.trim()).toBe('👩‍💻')
    expect(animate).toHaveBeenCalled()
    message.text += '，已生成 **项目清单**。'
    await nextTick()
    await vi.advanceTimersByTimeAsync(25)
    expect(host.textContent!.trim().length).toBeGreaterThan('👩‍💻'.length)
    expect(host.textContent).not.toContain('项目清单')
    message.streaming = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(600)
    expect(host.querySelector('strong')?.textContent).toBe('项目清单')
    animate.mockClear()
    message.id = 'history'
    message.text = '历史消息直接完整显示'
    await nextTick()
    expect(host.textContent?.trim()).toBe(message.text)
    expect(animate).not.toHaveBeenCalled()
  } finally {
    app.unmount()
    if (original) Object.defineProperty(Element.prototype, 'animate', original)
    else Reflect.deleteProperty(Element.prototype, 'animate')
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

const replyCases = nativeDrivers.flatMap(driverId => [true, false].map(streaming => ({ driverId, streaming })))
it.each(replyCases)('$driverId 新回复分批高亮，历史不重播（流式 $streaming）', async ({ driverId, streaming }) => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const host = document.createElement('div')
  const answer = { id: 'answer', role: 'assistant' as const, createdAt: '', text: '正在检查 **项目配置**', streaming: false }
  const arrived = ref(false)
  const finished = ref(false)
  const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
  const frames: Keyframe[][] = []
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value(this: Element, keys: Keyframe[]) {
    if (this.closest('.msg.ai .md-body')) frames.push(keys)
  } })
  const session = ref('first')
  const app = createApp(() => h(Pane, {
    detail: {
      id: session.value, driverId, title: '测试', workspace: 'personal', state: finished.value ? 'completed' : 'running',
      pendingInteraction: null, updatedAt: '', messageCount: arrived.value ? 2 : 1, hasPendingInteraction: false, lastPreview: '',
      messages: [{ id: 'prompt', role: 'user', text: '检查', createdAt: '' }, ...(arrived.value ? [{ ...answer, streaming: !finished.value, text: finished.value ? answer.text : '正在检查' }] : [])],
    },
    draftText: '', send: async () => false,
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  installEnterDirective(app)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    app.mount(host)
    arrived.value = true
    finished.value = !streaming
    await nextTick()
    const reply = () => host.querySelector('.msg.ai .msg-bubble')?.textContent?.trim()
    expect(reply()).toBe('正')
    expect(frames.some(keys => keys.some(k => k.opacity === 1 && k.color && k.filter && k.filter !== 'none'))).toBe(true)
    if (streaming) {
      await vi.advanceTimersByTimeAsync(25)
      finished.value = true
      await nextTick()
    }
    await vi.advanceTimersByTimeAsync(600)
    expect(host.querySelector('.msg.ai strong')?.textContent).toBe('项目配置')
    frames.length = 0
    session.value = 'history'
    await nextTick()
    expect(reply()).toBe('正在检查 项目配置')
    expect(frames).toHaveLength(0)
  } finally {
    app.unmount()
    if (original) Object.defineProperty(Element.prototype, 'animate', original)
    else Reflect.deleteProperty(Element.prototype, 'animate')
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('外部命令优先显示原生描述，缺失时推断共享动作标签', () => {
  const names = toolNames[toolLabelLocale(getLocale())]
  const input = "/bin/zsh -lc 'git diff'"
  const base = { status: 'completed' as const, updatedAt: '', input }
  const rows = externalChatRows([{ id: 'a', role: 'assistant', createdAt: '', text: '', tools: [
    { ...base, toolId: '1', title: 'commandExecution' },
    { ...base, toolId: '2', title: 'run_command', description: '核对改动范围' },
    { ...base, toolId: '3', title: 'commandExecution', commandAction: 'read', input: 'custom' },
  ] }])
  expect(rows[0]?.tools?.map(tool => toolActivityLabel(tool, key => key, () => false)))
    .toEqual([names.shell_git_diff, '核对改动范围', names.shell_read])
  expect(rows[0]?.tools?.[1]?.toolNativeDetails).toContain('核对改动范围')
  expect(rows[0]?.tools?.[0]?.toolInput).toBe(input)
})

it('连续工具共用一组，回复、用户消息和生图结果分隔后续工具', () => {
  const tool = (id: string, title = '搜索'): ExternalMessage => ({
    id, role: 'assistant', text: '', createdAt: '',
    tools: [{toolId: id, title, status: 'completed', summary: id, updatedAt: ''}],
  })
  const reply: ExternalMessage = {id:'reply', role:'assistant', text:'已找到', createdAt:''}
  const rows = externalChatRows([
    tool('1'), tool('2'), tool('3'), tool('4'), reply, tool('5', 'generate_image'), tool('6'),
    {...reply, id:'user', role:'user'}, tool('7'),
  ])
  expect(rows.map(r => r.tools?.length ?? r.msg.role)).toEqual([4, 'assistant', 1, 1, 'user', 1])
  expect(rows[0]?.tools?.map(t => t.toolResult)).toEqual(['1', '2', '3', '4'])
  expect(rows[1]?.msg).toBe(reply)
})

it('等待回执投影为系统提示文本，跨会话回报保留来源正文，普通消息不变', () => {
  const wait = {
    id: 'wait', role: 'user' as const, createdAt: '2026-01-01T09:00:00Z',
    text: '智能体等待回执\n[tool_result]agent_wait · success',
    notice: { kind: 'agent-wait' as const, text: '智能体等待回执 · 等待超时（进行中 1）' },
  }
  const task = {
    id: 'task', role: 'user' as const, createdAt: '',
    text: 'Background task “watch full CI”: succeeded.',
    notice: { kind: 'background-task' as const, text: '后台任务“watch full CI”已完成' },
  }
  const projected = externalChatMessages([
    { id: 'report', role: 'user', createdAt: '', text: '**回报正文**', handoffFrom: { sessionNumber: 8, sessionTitle: '项目周报', driverId: 'codex' } },
    wait, task,
    { id: 'plain', role: 'user', createdAt: '', text: '普通消息' },
  ])
  expect(projected.messages.map(message => ({ role: message.role, text: message.text }))).toEqual([
    { role: 'user', text: '**回报正文**' },
    { role: 'system', text: '智能体等待回执 · 等待超时（进行中 1）' },
    { role: 'system', text: '后台任务“watch full CI”已完成' },
    { role: 'user', text: '普通消息' },
  ])
  expect(projected.messages[0]?.agentMessage).toMatchObject({ from_session_title: '项目周报', from_agent: 'codex' })
  expect(projected.messages[1]?.html).toBeUndefined()
  expect(projected.messages[1]?._syncKey).toBe('wait')
  expect(projected.messages[2]?._syncKey).toBe('task')
  expect(projected.sourceById.get(2)?.id).toBe('wait')
  expect(projected.sourceById.get(3)?.id).toBe('task')
  expect(projected.messages.map(message => message.text).join('\n')).not.toMatch(/\[tool_result\]agent_wait|Background task/)
  const rows = externalChatRows([wait, task, { id: 'system', role: 'system', createdAt: '', text: '系统提示' }])
  expect(rows.map(row => row.body)).toEqual([
    '智能体等待回执 · 等待超时（进行中 1）', '后台任务“watch full CI”已完成', '系统提示',
  ])
})

it('外部智能体历史问答前后的导航和智能视图保留在摘要外', () => {
  const { messages } = externalChatMessages([
    { id: 'user', role: 'user', createdAt: '', text: '查看结果' },
    { id: 'step', role: 'assistant', createdAt: '', text: '正在整理' },
    { id: 'view', role: 'assistant', createdAt: '', text: '```gugu-ui\n@metric("总数", 3)\n```' },
    { id: 'answer', role: 'user', createdAt: '', text: '', questionRecord: { items: [{ question: '继续吗', answer: '继续' }] } },
    { id: 'link', role: 'assistant', createdAt: '', text: '[查看详情](https://example.org)' },
    { id: 'finish', role: 'assistant', createdAt: '', text: '完成' },
  ])
  const { rows } = projectChatRows(messages)
  expect(planChatWorkSummaries(rows, false)).toEqual([
    expect.objectContaining({ startIndex: 1, endIndex: 1, finalIndex: 4 }),
  ])
})

it('MiniMax 问卷作答历史投影为咕咕原生问答摘要，不渲染原始记录', () => {
  const projected = externalChatMessages([
    {
      id: 'answer', role: 'user', createdAt: '',
      text: '<questionnaire-response>\n  <requestId>ask-1</requestId>\n</questionnaire-response>\n\nQ: 要选哪个？  \nA: 选项 A',
      questionRecord: { items: [{ question: '要选哪个？', answer: '选项 A' }] },
    },
    { id: 'reply', role: 'assistant', createdAt: '', text: '你选的是「选项 A」。' },
  ])
  expect(projected.messages[0]).toMatchObject({
    role: 'interaction',
    text: '',
    interaction: {
      kind: 'question',
      title: externalLocal('需要回答', 'Question', '質問'),
      resolved: true,
      questions: [{ title: '要选哪个？' }],
      questionAnswers: [{ text: '选项 A' }],
    },
  })
  expect(projected.messages[0]?.html).toBeUndefined()
  expect(projected.messages[0]?._syncKey).toBe('answer')
  expect(projected.sourceById.get(1)?.id).toBe('answer')
  expect(projected.messages[1]).toMatchObject({ role: 'ai', text: '你选的是「选项 A」。' })
})

it('MiniMax 问卷作答历史按咕咕原生已提交问答卡片渲染', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const host = document.createElement('div')
  const app = createApp(() => h(Pane, {
    detail: {
      id: 'target', driverId: 'minimax', title: '目标', workspace: 'personal', state: 'idle',
      pendingInteraction: null, updatedAt: '', messageCount: 2, hasPendingInteraction: false, lastPreview: '',
      messages: [
        {
          id: 'answer', role: 'user', createdAt: '',
          text: '<questionnaire-response>\n  <requestId>ask-1</requestId>\n</questionnaire-response>\n\nQ: 要选哪个？  \nA: 选项 A',
          questionRecord: { items: [{ question: '要选哪个？', answer: '选项 A' }] },
        },
        { id: 'reply', role: 'assistant', createdAt: '', text: '你选的是「选项 A」。' },
      ],
    },
    draftText: '', send: async () => false,
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  installEnterDirective(app)
  app.provide('agentSessionLink', (id: number) => () => id)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  try {
    app.mount(host)
    expect(host.textContent).not.toContain('questionnaire-response')
    expect(host.querySelectorAll('.msg.user')).toHaveLength(0)
    const card = host.querySelector('.msg.interaction')
    expect(card?.querySelector('.interaction-question-label')?.textContent?.trim()).toBe('要选哪个？')
    expect(card?.querySelector('.interaction-question-answers li')?.textContent?.trim()).toBe('选项 A')
    expect(card?.querySelector('.interaction-resolved')?.textContent?.trim()).toBe(i18n.global.t('chatUi.submitted'))
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})

it('外部提问卡直接复用原生交互卡，选项、控制项与自定义回复保持原生样式', async () => {
  const { default: Card } = await import('@desktop/external-agents/components/InteractionPromptCard.vue')
  const host = document.createElement('div')
  const respond = vi.fn().mockResolvedValue(false)
  const flush = async () => { for (let i = 0; i < 3; i++) await nextTick() }
  const app = createApp(() => h(Card, {
    driverId: 'minimax',
    interaction: {
      requestId: 'r1', deliveryId: 'd1', kind: 'question', title: '需要回答', description: '请选择方案', createdAt: '',
      options: [
        { id: 'questionnaire:ask-1:a', label: '选项 A', kind: 'allow_once' },
        { id: 'questionnaire:ask-1:b', label: '选项 B', kind: 'allow_once' },
        { id: 'questionnaire:ask-1:done', label: '提交所选', kind: 'allow_once', control: 'submit' },
        { id: 'questionnaire:ask-1:cancel', label: '在对话中回复', kind: 'deny' },
      ],
    },
    respond,
  })).use(i18n)
  try {
    app.mount(host)
    await nextTick()
    expect(host.querySelector('.interaction-bubble.is-choice')).toBeTruthy()
    expect(host.querySelector('.confirmation-gate-card')).toBeNull()
    expect(host.querySelector('.question-selection-mode')).toBeNull()
    expect(host.querySelector('.question-controls')).toBeNull()
    expect(host.textContent).not.toContain('在对话中回复')
    const rows = Array.from(host.querySelectorAll<HTMLButtonElement>('.interaction-actions .interaction-option'))
    expect(rows.map(row => row.querySelector('.interaction-choice-label')?.textContent?.trim()))
      .toEqual(['选项 A', '选项 B', externalLabel('提交所选'), i18n.global.t('chatUi.customReply')])
    expect(rows.filter(row => row.classList.contains('is-custom-choice'))).toHaveLength(1)
    for (const row of rows) {
      expect(row.querySelector('.interaction-choice-marker')).toBeTruthy()
      expect(row.querySelector('.interaction-choice-arrow')).toBeTruthy()
    }
    rows[1]!.click()
    await flush()
    expect(respond).toHaveBeenCalledWith({ requestId: 'r1', optionId: 'questionnaire:ask-1:b' })
    expect(rows[1]!.disabled).toBe(false)
    rows[2]!.click()
    await flush()
    expect(respond).toHaveBeenLastCalledWith({ requestId: 'r1', optionId: 'questionnaire:ask-1:done' })
    // 自定义回复沿用原生折叠输入框；提交时携带取消项编号和原文，由响应层续发消息。
    const customRow = rows[3]!
    expect(customRow.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('textarea.interaction-answer-input')).toBeNull()
    customRow.click()
    await nextTick()
    expect(customRow.getAttribute('aria-expanded')).toBe('true')
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea.interaction-answer-input')
    expect(textarea?.getAttribute('placeholder')).toBe(i18n.global.t('chatUi.interactionAnswerPlaceholder'))
    const submitCustom = host.querySelector<HTMLButtonElement>('.interaction-answer button')
    expect(submitCustom?.textContent?.trim()).toBe(i18n.global.t('chatUi.interactionAnswerSubmit'))
    expect(submitCustom?.disabled).toBe(true)
    textarea!.value = ' 自定义答案 '
    textarea!.dispatchEvent(new Event('input'))
    await nextTick()
    expect(submitCustom?.disabled).toBe(false)
    textarea!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flush()
    expect(respond).toHaveBeenLastCalledWith({ requestId: 'r1', optionId: 'questionnaire:ask-1:cancel', followUp: '自定义答案' })
  } finally {
    app.unmount()
  }
})

it('无选项外部提问自动展开原生行内输入，提交文本按协议回传', async () => {
  const { default: Card } = await import('@desktop/external-agents/components/InteractionPromptCard.vue')
  const mount = (options: { id: string; label: string; kind: 'allow_once' | 'deny' }[]) => {
    const host = document.createElement('div')
    const respond = vi.fn().mockResolvedValue(false)
    const app = createApp(() => h(Card, {
      driverId: 'minimax',
      interaction: { requestId: 'r2', deliveryId: 'd2', kind: 'question', title: '需要回答', description: '请补充说明', createdAt: '', options },
      respond,
    })).use(i18n)
    app.mount(host)
    return { host, respond, app }
  }
  const submit = async (host: HTMLElement, text: string) => {
    const input = host.querySelector<HTMLTextAreaElement>('textarea.interaction-answer-input')!
    expect(input).not.toBeNull()
    input.value = text
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(host.querySelector<HTMLButtonElement>('.interaction-answer button')!.disabled).toBe(false)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    for (let i = 0; i < 3; i++) await nextTick()
  }
  const withCancel = mount([{ id: 'questionnaire:ask-2:cancel', label: '取消', kind: 'deny' }])
  try {
    await nextTick()
    await submit(withCancel.host, '补充说明')
    expect(withCancel.respond).toHaveBeenCalledWith({ requestId: 'r2', optionId: 'questionnaire:ask-2:cancel', followUp: '补充说明' })
  } finally {
    withCancel.app.unmount()
  }
  const plain = mount([])
  try {
    await nextTick()
    await submit(plain.host, '直接回答')
    expect(plain.respond).toHaveBeenCalledWith({ requestId: 'r2', answer: '直接回答' })
  } finally {
    plain.app.unmount()
  }
})

it('外部权限确认卡保留风险徽标与确认门样式', async () => {
  const { default: Card } = await import('@desktop/external-agents/components/InteractionPromptCard.vue')
  const host = document.createElement('div')
  const respond = vi.fn().mockResolvedValue(false)
  const app = createApp(() => h(Card, {
    driverId: 'minimax',
    interaction: {
      requestId: 'p1', deliveryId: 'd3', kind: 'permission', title: '请求执行操作', description: '请核对操作范围，仅本次有效。', createdAt: '', risk: 'high',
      target: 'rm -rf /tmp/demo',
      options: [
        { id: 'allow', label: '仅本次允许', kind: 'allow_once' },
        { id: 'deny', label: '拒绝', kind: 'deny' },
      ],
    },
    respond,
  })).use(i18n)
  try {
    app.mount(host)
    expect(host.querySelector('.confirmation-gate-card.ea-interaction')).toBeTruthy()
    expect(host.querySelector('.ea-interaction-source')?.textContent?.trim()).toBeTruthy()
    expect(host.querySelector('.ea-interaction-risk')?.textContent?.trim()).toBe(externalLabel('高风险'))
    expect(host.querySelector('.confirmation-gate-command')?.textContent?.trim()).toBe('rm -rf /tmp/demo')
    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.confirmation-gate-actions button'))
    expect(buttons.map(button => button.textContent?.trim())).toEqual([externalLabel('仅本次允许'), externalLabel('拒绝')])
    buttons[0]!.click()
    await nextTick()
    expect(respond).toHaveBeenCalledWith({ optionId: 'allow' })
  } finally {
    app.unmount()
  }
})

it('自定义答案提交后先取消提问，再把输入文本入队发送', async () => {
  const { useExternalAgents } = await import('@desktop/external-agents/composables/useExternalAgents')
  const { createExternalClient } = await import('@desktop/external-agents/client')
  const { createGuguConnection } = await import('@desktop/external-agents/guguService')
  const waiting = {
    id: 'sample', sessionNumber: 2147483650, driverId: 'minimax', title: '测试', workspace: 'personal', directoryId: 'personal',
    state: 'waiting', updatedAt: '', messageCount: 1, hasPendingInteraction: true, lastPreview: '', messages: [],
    pendingInteraction: {
      requestId: 'r1', deliveryId: 'd1', kind: 'question', title: '需要回答', description: '请选择方案', createdAt: '',
      options: [
        { id: 'questionnaire:ask-1:a', label: '选项 A', kind: 'allow_once' },
        { id: 'questionnaire:ask-1:cancel', label: '在对话中回复', kind: 'deny' },
      ],
    },
  }
  const responded = { ...waiting, pendingInteraction: null }
  const queued = { ...responded, queue: [{ key: 1, version: 1, clientId: 'c', text: '自定义答案', attachments: 0 }] }
  const detail = vi.fn().mockResolvedValueOnce(responded).mockResolvedValueOnce(queued)
  const scope = effectScope()
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail }))!
  try {
    agents.selectedSessionId.value = waiting.id
    agents.selectedDetail.value = waiting
    agents.connections.value = [{ ...createGuguConnection(), driverId: 'minimax' }]
    expect(await agents.respondInteraction({ optionId: 'questionnaire:ask-1:cancel', followUp: ' 自定义答案 ' })).toBe(true)
    expect(detail).toHaveBeenNthCalledWith(1, {
      action: 'respond', id: 'sample', requestId: 'r1', payload: { optionId: 'questionnaire:ask-1:cancel' },
    })
    expect(detail).toHaveBeenNthCalledWith(2, expect.objectContaining({
      action: 'send', id: 'sample', directoryId: 'personal', text: '自定义答案', enqueue: true,
    }))
  } finally { scope.stop() }
})

it('响应提问失败时返回 false，供交互卡复位提交态', async () => {
  const { useExternalAgents } = await import('@desktop/external-agents/composables/useExternalAgents')
  const { createExternalClient } = await import('@desktop/external-agents/client')
  const { createGuguConnection } = await import('@desktop/external-agents/guguService')
  const waiting = {
    id: 'sample', sessionNumber: 2147483651, driverId: 'minimax', title: '测试', workspace: 'personal', directoryId: 'personal',
    state: 'waiting', updatedAt: '', messageCount: 1, hasPendingInteraction: true, lastPreview: '', messages: [],
    pendingInteraction: {
      requestId: 'r2', deliveryId: 'd2', kind: 'question', title: '需要回答', description: '请选择方案', createdAt: '',
      options: [
        { id: 'questionnaire:ask-2:a', label: '选项 A', kind: 'allow_once' },
        { id: 'questionnaire:ask-2:cancel', label: '取消', kind: 'deny' },
      ],
    },
  }
  const detail = vi.fn().mockRejectedValueOnce(new Error('连接断开'))
  const scope = effectScope()
  const agents = scope.run(() => useExternalAgents({ ...createExternalClient(), detail }))!
  try {
    agents.selectedSessionId.value = waiting.id
    agents.selectedDetail.value = waiting
    agents.connections.value = [{ ...createGuguConnection(), driverId: 'minimax' }]
    expect(await agents.respondInteraction({ optionId: 'questionnaire:ask-2:a' })).toBe(false)
  } finally { scope.stop() }
})

it('等待回执在会话详情中显示为居中系统胶囊，跨会话回报保留来源头', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const host = document.createElement('div')
  const select = vi.fn()
  const app = createApp(() => h(Pane, {
    detail: {
      id: 'target', driverId: 'codex', title: '目标', workspace: 'personal', state: 'idle',
      pendingInteraction: null, updatedAt: '', messageCount: 4, hasPendingInteraction: false, lastPreview: '',
      messages: [
        { id: 'report', role: 'user', createdAt: '', text: '**回报正文**', handoffFrom: { sessionNumber: 8, sessionTitle: '项目周报', driverId: 'codex' } },
        { id: 'wait', role: 'user', createdAt: '', text: '智能体等待回执\n[tool_result]agent_wait · success',
          notice: { kind: 'agent-wait', text: '智能体等待回执 · 等待超时（进行中 1）' } },
        { id: 'task', role: 'user', createdAt: '', text: 'Background task “watch full CI”: succeeded.',
          notice: { kind: 'background-task', text: '后台任务“watch full CI”已完成' } },
        { id: 'plain', role: 'user', createdAt: '', text: '普通消息' },
      ],
    },
    draftText: '', send: async () => false,
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  installEnterDirective(app)
  app.provide('agentSessionLink', (id: number) => () => select(id))
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  try {
    app.mount(host)
    expect(Array.from(host.querySelectorAll('.ea-msg-system')).map(el => el.textContent?.trim())).toEqual([
      '智能体等待回执 · 等待超时（进行中 1）',
      '后台任务“watch full CI”已完成',
    ])
    expect(host.querySelector('.msg.member .msg-bubble')?.textContent).toContain('回报正文')
    expect(host.querySelector('.msg.member button')?.textContent).toContain('项目周报')
    expect(host.querySelectorAll('.msg.user')).toHaveLength(1)
    expect(host.querySelector('.msg.user')?.textContent).toContain('普通消息')
    expect(host.textContent).not.toMatch(/\[tool_result\]agent_wait|Background task/)
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})

const insertQuote = vi.fn()
vi.mock('@desktop/external-agents/components/ExternalComposer.vue', () => ({
  default: { setup(_: unknown, { expose }: { expose: (api: object) => void }) {
    expose({ insertMessageQuote: insertQuote })
    return () => null
  } },
}))

it('智能体转入与用户输入即使同文也分别显示，点击来源可回到原会话', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const host = document.createElement('div')
  const select = vi.fn()
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
  const message = { role: 'user' as const, text: '核对文件', createdAt: '' }
  const app = createApp(() => h(Pane, {
    detail: {
      id: 'target', driverId: 'codex', title: '目标', workspace: 'personal', state: 'idle',
      pendingInteraction: null, updatedAt: '', messageCount: 2, hasPendingInteraction: false, lastPreview: '',
      messages: [
        { ...message, id: 'one', handoffFrom: { sessionNumber: 8, sessionTitle: '项目周报', driverId: 'gugu' } },
        { ...message, id: 'two' },
        { id: 'three', role: 'assistant', createdAt: '2026-01-01T09:15:00Z', text: '**核对完成**' },
        { id: 'four', role: 'assistant', createdAt: '', text: '进行中', streaming: true },
      ],
    },
    draftText: '', send: async () => false,
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  installEnterDirective(app)
  app.provide('agentSessionLink', (id: number) => () => select(id))
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  try {
    app.mount(host)
    const source = host.querySelector<HTMLButtonElement>('.msg.member button')
    expect(source?.textContent).toContain('项目周报')
    expect(host.querySelector('.msg.member .msg-bubble')?.textContent).toContain('核对文件')
    expect(host.querySelector('.msg.user')?.textContent?.trim()).toBe('核对文件')
    source!.click()
    expect(select).toHaveBeenCalledWith(8)
    const buttons = (key: string) => Array.from(host.querySelectorAll<HTMLButtonElement>(
      'button[aria-label="' + i18n.global.t(key) + '"]',
    ))
    expect(buttons('chatUi.pin')).toHaveLength(0)
    expect(host.querySelectorAll('.msg-time')).toHaveLength(1)
    buttons('chat.copy')[2]!.click()
    expect(writeText).toHaveBeenCalledWith('**核对完成**')
    const quotes = buttons('chatUi.quoteMessage')
    expect(quotes).toHaveLength(3)
    quotes.forEach(button => button.click())
    expect(insertQuote.mock.calls).toEqual([['核对文件', 'gugu'], ['核对文件', 'self'], ['**核对完成**', 'codex']])
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})

it('纯图片消息保留缩略图，文本文件可展开且不解析为网页', async () => {
  const { default: ExternalAttachments } = await import('@desktop/external-agents/components/ExternalAttachments.vue')
  const { default: GlobalPreviewLightbox } = await import('@/components/common/viewers/GlobalPreviewLightbox.vue')
  const { closePreviewLightbox } = await import('@/composables/shared/usePreviewLightbox')
  const rows = externalChatRows([
    { id: 'media', role: 'user', createdAt: '', text: '', media: [{ type: 'image', data: 'AQ==', mimeType: 'image/png' }] },
    { id: 'file', role: 'user', createdAt: '', text: '看看\n\n[示例.md]\n<script>示例</script>' },
  ])
  expect(rows).toHaveLength(2)
  expect(rows[1]?.body).toBe('看看')
  expect(externalChatRows([{ id: 'single', role: 'user', createdAt: '', text: '[示例.txt]\n文件正文' }])[0]?.files)
    .toEqual([{ name: '示例.txt', content: '文件正文' }])
  const host = document.createElement('div')
  const app = createApp(() => [
    ...rows.map(row => h(ExternalAttachments, { message: row.msg, files: row.files })),
    h(GlobalPreviewLightbox),
  ]).use(i18n)
  try {
    app.mount(host)
    expect(host.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AQ==')
    host.querySelector('img')?.click()
    await nextTick()
    expect(document.body.querySelector('[role="dialog"] img')?.getAttribute('src')).toBe('data:image/png;base64,AQ==')
    host.querySelector('summary')?.click()
    expect(host.querySelector('details')?.open).toBe(true)
    expect(host.querySelector('pre')?.textContent).toBe('<script>示例</script>')
    expect(host.querySelector('script')).toBeNull()
  } finally {
    closePreviewLightbox()
    app.unmount()
  }
})

it('createBottomFollow 跟随内容和视口变高，向上阅读时不抢位置', () => {
  const el = document.createElement('div')
  let height = 900
  let size = 400
  let top = 500
  Object.defineProperties(el, {
    scrollHeight: { get: () => height },
    clientHeight: { get: () => size },
    scrollTop: { get: () => top, set: (n: number) => { top = Math.min(n, height - size) } },
  })
  const bottom = createBottomFollow()
  bottom.pin(el)
  expect(bottom.isPinned()).toBe(true)
  // 热更新或 Markdown 重绘先截短列表，再于同帧撑开。
  height += 240
  el.scrollTop = 120
  bottom.record(el)
  bottom.reconcile(el)
  expect(top).toBe(740)
  size -= 30
  bottom.reconcile(el)
  expect(top).toBe(770)
  // 滚动范围没变、用户主动上翻 → 解除跟随。
  el.scrollTop -= 40
  bottom.record(el)
  expect(bottom.isPinned()).toBe(false)
  height += 100
  bottom.reconcile(el)
  expect(top).toBe(730)
  // 手动跳回底部后重新锁定。
  el.scrollTop = height - size
  bottom.pin(el)
  expect(bottom.isPinned()).toBe(true)
  height += 100
  bottom.reconcile(el)
  expect(top).toBe(height - size)
})

it('外部会话顶部显示会话名，单击改名只提交当前会话，切换后退出编辑', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const host = document.createElement('div')
  document.body.append(host)
  const current = ref({ id: 'first', title: '项目周报' })
  const rename = vi.fn((_id: string, title: string) => { current.value.title = title })
  const app = createApp(() => h(Pane, {
    detail: {
      ...current.value, driverId: 'codex', workspace: 'personal', state: 'idle',
      pendingInteraction: null, updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [],
    },
    draftText: '', send: async () => false, onRename: rename,
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  installEnterDirective(app)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const title = () => host.querySelector<HTMLElement>('header [contenteditable]')!
  try {
    app.mount(host)
    expect(title().textContent).toBe('项目周报')
    title().click()
    await nextTick()
    title().textContent = ' 本周进度 '
    title().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await nextTick()
    expect(rename).toHaveBeenCalledExactlyOnceWith('first', '本周进度')
    expect(title().textContent).toBe('本周进度')
    title().click()
    await nextTick()
    title().textContent = '未提交'
    current.value = { id: 'second', title: '新会话' }
    await nextTick()
    expect(title().textContent).toBe('新会话')
    expect(title().getAttribute('contenteditable')).toBe('false')
    expect(rename).toHaveBeenCalledOnce()
  } finally {
    app.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('点击外部会话历史回复的代码块按钮会复制完整源码', async () => {
  const source = 'const text = "<中文>"\n  console.log(text)'
  const message: ExternalMessage = {
    id: 'code', role: 'assistant', text: '~~~ts\n' + source + '\n~~~', createdAt: '', streaming: false,
  }
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(ExternalReply, { message, hasFollowingMessage: false }).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  const writeText = vi.fn(async (_text: string) => {})
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    app.mount(host)
    host.querySelector<HTMLButtonElement>('.md-copy-btn')!.click()
    expect(writeText).toHaveBeenCalledExactlyOnceWith(source)
  } finally {
    app.unmount()
    host.remove()
    if (original) Object.defineProperty(navigator, 'clipboard', original)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('外部会话点击文件图标和相对路径时分别传递行范围与单行，普通网页链接不变', () => {
  const open = vi.fn()
  const host = document.createElement('div')
  const message: ExternalMessage = {
    id: 'links', role: 'assistant', createdAt: '',
    text: '[markdown.css#L6-L9](file:///sample/a%20b/markdown.css#L6-L9) [查看定义](src/style.css:8:2) [文档](https://example.org/a.ts#L3)',
  }
  const app = createApp(ExternalReply, { message, hasFollowingMessage: false, onOpenFile: open }).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  try {
    app.mount(host)
    const anchors = host.querySelectorAll('a')
    expect(anchors[0]!.textContent).toBe('markdown.css L6-L9')
    expect(anchors[1]!.textContent).toBe('查看定义 L8')
    expect(anchors[2]!.href).toBe('https://example.org/a.ts#L3')
    expect(anchors[2]!.textContent).toBe('文档')
    expect(anchors[0]!.querySelector('svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false)
    anchors[1]!.click()
    expect(open.mock.calls).toEqual([
      [{ path: '/sample/a b/markdown.css', absolute: true, sourceLines: { start: 6, end: 9 } }],
      [{ path: 'src/style.css', absolute: false, sourceLines: { start: 8, end: 8 } }],
    ])
  } finally { app.unmount() }
})

it('会话中的绝对路径先解析授权引用，相对路径跟随会话工作区，系统打开只收到文件', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const { encodeFileReferenceId } = await import('@gugu/core/file-reference')
  const { fileOpenAccessKey } = await import('@/services/fileOpenAccess')
  const { pathFileAccessKey } = await import('@/services/pathFileAccess')
  const { pathFilesApi } = await import('@/services/api')
  const { openPlatformPreviewKey } = await import('@/stores/preview')
  const file = { directoryId: 'desktop:11111111-1111-4111-8111-111111111111' as const, relativePath: 'src/base.css' }
  const id = encodeFileReferenceId(file)
  const resolveLibraryLink = vi.fn(async () => ({ id, kind: 'file' as const }))
  const reference = vi.fn(async () => ({ id, type: 'file' as const, label: 'base.css' }))
  const openInSystem = vi.fn(async () => {})
  const preview = vi.fn(() => true)
  const project = vi.fn(async () => true)
  const { openProjectReferenceKey } = await import('@/composables/mind/useMindRefActions')
  let preference: 'preview' | 'system' = 'preview'
  const host = document.createElement('div')
  const app = createApp(() => h(Pane, {
    detail: {
      id: 'links', directoryId: file.directoryId, driverId: 'codex', title: '文件', workspace: 'sample', state: 'idle',
      pendingInteraction: null, updatedAt: '', messageCount: 1, hasPendingInteraction: false, lastPreview: '',
      messages: [{ id: 'prompt', role: 'user', createdAt: '', text: '@样例 @base.css', references: [
        { type: 'project', id: '37', label: '样例' }, { type: 'file', id, label: 'base.css' },
      ] }, { id: 'answer', role: 'assistant', createdAt: '', text: '[定义](/sample/src/base.css#L3) [源码](src/base.css#L7-L9)' }],
    }, draftText: '', send: async () => false,
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
    .provide(pathFileAccessKey, { ...pathFilesApi, resolveLibraryLink, reference })
    .provide(fileOpenAccessKey, { getOpenPreference: () => preference, canOpenInSystem: () => true, openInSystem })
    .provide(openPlatformPreviewKey, preview)
    .provide(openProjectReferenceKey, project)
  installEnterDirective(app)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  try {
    app.mount(host)
    const anchors = host.querySelectorAll('a')
    anchors[0]!.click()
    await vi.waitFor(() => expect(preview).toHaveBeenCalledWith(expect.objectContaining({
      workspaceFile: file, sourceLines: { start: 3, end: 3 },
    }), null))
    expect(resolveLibraryLink).toHaveBeenCalledExactlyOnceWith('file:///sample/src/base.css')
    preference = 'system'
    anchors[1]!.click()
    await vi.waitFor(() => expect(openInSystem).toHaveBeenCalledExactlyOnceWith(file))
    expect(reference).toHaveBeenCalledExactlyOnceWith(file)
    const chips = host.querySelectorAll<HTMLElement>('.msg.user .chat-reference')
    chips[0]!.click()
    chips[1]!.click()
    await vi.waitFor(() => expect(project).toHaveBeenCalledExactlyOnceWith(37))
    expect(openInSystem).toHaveBeenCalledTimes(2)
    expect(preview).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})

it('外部消息中的活动、笔记、画布便签、目录和拖入文件通过桌面入口定位', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const { chatCalendarEventsKey } = await import('@/components/common/chat/messages/chatPresentationAccess')
  const { fileOpenAccessKey } = await import('@/services/fileOpenAccess')
  const { pathFileAccessKey } = await import('@/services/pathFileAccess')
  const { pathFilesApi } = await import('@/services/api')
  const { desktopData } = await import('@desktop/bridge/bridge')
  const { useUiStore } = await import('@/stores/ui')
  const { routerKey } = await import('vue-router')
  const { eventsApi } = await import('@/api/calendar')
  const web = vi.spyOn(eventsApi, 'get').mockRejectedValue(new Error())
  const push = vi.fn()
  const openDroppedReference = vi.fn(async () => null)
  vi.spyOn(desktopData, 'notes').mockResolvedValue([])
  vi.spyOn(desktopData, 'canvasNoteLocation').mockResolvedValue({ canvasId: 4 })
  const host = document.createElement('div')
  const pinia = createPinia()
  const app = createApp(() => h(Pane, {
    detail: {
      id: 'session', driverId: 'workbuddy', title: '样例', workspace: 'personal', state: 'idle',
      pendingInteraction: null, updatedAt: '', messageCount: 1, hasPendingInteraction: false, lastPreview: '',
      messages: [{ id: 'user', role: 'user', createdAt: '', text: '@活动 @笔记 @便签 @目录 @拖入', references: [
        { type: 'event', id: '20', label: '活动' }, { type: 'note', id: '2', label: '笔记' },
        { type: 'canvas_note', id: '3', label: '便签' }, { type: 'folder', id: 'personal/test', label: '目录' },
        { type: 'file', id: 'drop-sample', label: '拖入' },
      ] }],
    }, draftText: '', send: async () => false,
  })).use(pinia).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
    .provide(routerKey, { push } as unknown as import('vue-router').Router)
    .provide(chatCalendarEventsKey, async () => [])
    .provide(pathFileAccessKey, { ...pathFilesApi, reference: vi.fn(async () => ({ id: 'personal/test', type: 'folder' as const, label: '目录' })) })
    .provide(fileOpenAccessKey, { getOpenPreference: () => 'preview', canOpenInSystem: () => false, openInSystem: async () => {}, openDroppedReference })
  installEnterDirective(app)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  try {
    app.mount(host)
    const state = useUiStore(pinia)
    for (const chip of host.querySelectorAll<HTMLElement>('.msg.user .chat-reference')) chip.click()
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith('/canvases'))
    expect(state.pendingCalendarEvent).toEqual({ id: 20 })
    expect(push).toHaveBeenCalledWith('/calendar')
    expect(web).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith({ path: '/notes', query: { object_id: '2' } })
    expect(state.pendingCanvasTarget).toEqual({ canvasId: 4, nodeId: 3 })
    expect(push).toHaveBeenCalledWith('/files')
    expect(state.pendingFileTarget?.pathFile.relativePath).toBe('test')
    expect(openDroppedReference).toHaveBeenCalledWith('drop-sample')
  } finally { app.unmount(); vi.unstubAllGlobals(); vi.restoreAllMocks() }
})

it('本地文件识别拒绝远程地址、越界路径和无效行号，保留编码文件名', async () => {
  const { localFileLink } = await import('@desktop/external-agents/utils/localFileLinks')
  for (const href of ['https://example.org/a.ts#L2', '//example.org/a.ts', 'file://host/x.ts', 'javascript:a.js',
    '../a.ts', '%2e%2e/a.ts', 'src%2fa.ts', 'file:///sample/a.ts#L0', 'x.css#L9-L2', 'x.css#L99999999999999999999'])
    expect(localFileLink(href)).toBeUndefined()
  expect(localFileLink('/sample/测试%23a.ts#L2')).toEqual({
    absolute: true, path: '/sample/测试#a.ts', sourceLines: { start: 2, end: 2 },
  })
  expect(localFileLink('file:///C:/sample/test.ts:7')).toMatchObject({ path: 'C:/sample/test.ts', absolute: true })
})

it('原生历史中的文件引用只显示一次，独立附件和额外的同名标签仍保留', async () => {
  const { default: ExternalAttachments } = await import('@desktop/external-agents/components/ExternalAttachments.vue')
  const { renderChatMd } = await import('@/components/common/chat/messages/markdown')
  const message = reactive<ExternalMessage>({
    id: 'sample', role: 'user', createdAt: '', text: '我@的是什么',
    references: [{ id: 'history-0', type: 'file', label: 'README.md' }],
    fileLabels: ['README.md'],
  })
  const host = document.createElement('div')
  const app = createApp(() => [
    h(ExternalAttachments, { message, files: [] }),
    h('div', { innerHTML: renderChatMd(message.text, message.references) }),
  ]).use(i18n)
  try {
    app.mount(host)
    expect(host.textContent?.match(/README\.md/g)).toHaveLength(1)
    expect(host.querySelector('.chat-reference')?.textContent).toBe('README.md')
    expect(host.querySelector('.msg-files')).toBeNull()
    message.fileLabels = ['README.md', '附件.pdf', 'README.md']
    await nextTick()
    expect(host.querySelector('.msg-files')?.textContent).toContain('附件.pdf')
    expect(host.querySelector('.msg-files')?.textContent?.match(/README\.md/g)).toHaveLength(1)
  } finally { app.unmount() }
})

it('持续计时使用本轮起点，切回会话不中断，终态立即移除', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const host = document.createElement('div')
  const active = ref(true)
  const finished = ref(false)
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  const start = Date.now() - 3599000
  const app = createApp(() => h(Pane, {
    detail: {
      id: active.value ? 'first' : 'second', driverId: 'codex', title: '测试', workspace: 'personal',
      persistentRun: active.value, persistentStartedAt: active.value ? start : undefined,
      state: finished.value ? 'completed' : 'running', pendingInteraction: null, updatedAt: '',
      messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [],
    },
    draftText: '', send: async () => false,
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  installEnterDirective(app)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const timer = () => host.querySelector('[role="timer"]')?.textContent
  try {
    app.mount(host)
    expect(timer()).toContain('00:59:59')
    await vi.advanceTimersByTimeAsync(1000)
    expect(timer()).toContain('01:00:00')
    active.value = false
    await nextTick()
    expect(timer()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(5000)
    active.value = true
    await nextTick()
    expect(timer()).toContain('01:00:05')
    finished.value = true
    await nextTick()
    expect(timer()).toBeUndefined()
  } finally {
    app.unmount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('外部会话查找可见正文，支持快捷键、循环切换和换会话清理', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const host = document.createElement('div')
  document.body.append(host)
  const active = ref(true)
  const finished = ref(false)
  const start = Date.now() - 3599000
  const app = createApp(() => h(Pane, {
    detail: {
      id: active.value ? 'first' : 'second', driverId: 'codex', title: '测试', workspace: 'personal',
      persistentRun: active.value, persistentStartedAt: active.value ? start : undefined,
      state: finished.value ? 'completed' : 'running', pendingInteraction: null, updatedAt: '',
      messageCount: 2, hasPendingInteraction: false, lastPreview: '', messages: [
        { id: 'prompt', role: 'user', text: '查找样例', createdAt: '' },
        { id: 'answer', role: 'assistant', text: '[样例](https://example.com/样例)', createdAt: '' },
      ],
    },
    draftText: '', send: async () => false,
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  installEnterDirective(app)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  try {
    app.mount(host)
    expect(host.querySelector(`button[aria-label="${i18n.global.t('viewerUi.findInChat')}"]`)).toBeNull()
    expect(host.querySelector('[role="search"]')).toBeNull()
    const message = host.querySelector<HTMLElement>('.msg-bubble')!
    await key(message, 'f')
    expect(host.querySelector('[role="search"]')).toBeNull()
    await key(message, 'f', { ctrlKey: true })
    const input = host.querySelector<HTMLInputElement>('[role="search"] input')!
    input.value = '样例'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    const count = () => host.querySelector('[role="search"] [role="status"]')?.textContent
    const expected = (current: number) => i18n.global.t('viewerUi.findCount', { current, total: 2 })
    expect(count()).toBe(expected(1))
    async function key(target: HTMLElement, key: string, options: KeyboardEventInit = {}) {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }))
      await nextTick()
    }
    await key(input, 'Enter', { shiftKey: true })
    expect(count()).toBe(expected(2))
    await key(input, 'Enter')
    expect(count()).toBe(expected(1))
    await key(input, 'Escape')
    expect(host.querySelector('[role="search"]')).toBeNull()
    await key(message, 'f', { metaKey: true })
    expect(host.querySelector('[role="search"]')).toBeTruthy()
    active.value = false
    await nextTick()
    expect(host.querySelector('[role="search"]')).toBeNull()
  } finally {
    app.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

it('工具卡随界面语言变化，第三方名称和原生详情保持原文', () => {
  const previous = i18n.global.locale.value
  const message: ExternalMessage = { id: 'a', role: 'tool', text: '', createdAt: '', tools: [
    { toolId: '1', title: '', status: 'completed', updatedAt: '', toolName: 'read_file' },
    { toolId: '2', title: '', status: 'completed', updatedAt: '', serverName: 'github', toolName: 'search_issues' },
    { toolId: '3', title: '', status: 'completed', updatedAt: '', serverName: 'gugu', toolName: 'gugu_call_tool',
      businessToolName: 'note_update', nativeTitle: '原生标题' },
  ] }
  try {
    for (const locale of ['zh-CN', 'en-US', 'ja-JP'] as const) {
      i18n.global.locale.value = locale
      const tools = externalChatRows([message])[0]?.tools
      const names = toolNames[toolLabelLocale(locale)]
      expect(tools?.map(tool => toolActivityLabel(tool, key => key, () => false))).toEqual([
        names.shell_read, 'github · search_issues', (locale === 'zh-CN' ? '咕咕 MCP' : 'Gugu MCP') + ' · ' + names.note_update,
      ])
      expect(tools?.[2]?.toolNativeDetails).toContain('原生标题')
    }
  } finally {
    i18n.global.locale.value = previous
  }
})

it('历史加载报错时仍展示本轮错误，成功的新一轮不残留上轮提示', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const host = document.createElement('div')
  const failed = ref(true)
  const message = '模型服务暂时不可用，请稍后重试或切换模型。'
  const app = createApp(() => h(Pane, {
    detail: {
      id:'test', driverId:'workbuddy', title:'测试', workspace:'personal', state:failed.value ? 'failed' : 'completed',
      pendingInteraction:null, updatedAt:'', messageCount:0, hasPendingInteraction:false, lastPreview:'', messages:[],
      ...(failed.value && {lastError:'历史加载失败',runFailure:{
        code:'provider_unavailable' as const, stage:'generation' as const, message, retryable:true,
      }}),
    },
    draftText:'', send:async () => false,
  })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  installEnterDirective(app)
  vi.stubGlobal('matchMedia', () => ({matches:false,addEventListener(){},removeEventListener(){}}))
  try {
    app.mount(host)
    const { label } = await import('@desktop/external-agents/utils/locale')
    expect(host.textContent).toContain(label(message))
    failed.value = false
    await nextTick()
    expect(host.textContent).not.toContain(label(message))
  } finally { app.unmount(); vi.unstubAllGlobals() }
})

it.each(['codex','antigravity','dsh','workbuddy'])('%s 外部回复渲染隐式列表、授权项目与文件夹',async driver=>{
  const { pathFileAccessKey } = await import('@/services/pathFileAccess')
  const { desktopPathFileAccess } = await import('@desktop/files/pathFileAccess')
  const text = ['摘要','','```gugu-ui',`@state(more: false)
@section(label: "评审 · 资料") {
  @project(2)
  @folder("/personal/review")
  @item("检查项甲", detail: "已通过")
  @item("检查项乙", value: 1, detail: "待确认")
}
@button(label: "更多", toggle: more)
@stack(when: "more:true") {
  @slider(id: x, label: "上限", min: 0, max: 4, value: 2, color: teal)
  @metric(label: "已选", bind: count(rows))
  @list(id: rows, filter: lte(x)) {
    @item(label: "方案 A", value: 1)
    @item(label: "方案 B", value: 3)
  }
}
@metric(label: "总量", value: 3, color: cyan)
@list(filter: lte(x)) {
  @item(label: "缺值")
}`,'```'].join('\n')
  const message: ExternalMessage = {id:driver,role:'assistant',text,createdAt:''}
  const resolveLibraryLink = vi.fn(async ()=>({id:'personal/review',kind:'folder' as const}))
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const app = createApp(()=>h(Pane,{
    detail: {
      id:'session', driverId:driver, title:'测试', workspace:'personal', state:'completed',
      pendingInteraction:null, updatedAt:'', messageCount:2, hasPendingInteraction:false, lastPreview:'',
      messages:[{id:'prompt',role:'user',text:'查看项目和文件夹',createdAt:''},message],
    }, draftText:'', send:async()=>false,
  }))
    .use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess)
    .provide(projectAccessKey,{...desktopProjectAccess,get:async ()=>({id:2,name:'春季展览',status:'active',stages:[]} as any)})
    .provide(pathFileAccessKey,{...desktopPathFileAccess,resolveLibraryLink,entries:async()=>[],
      reference:async()=>({id:'personal/review',type:'folder',label:'评审目录'})})
  installEnterDirective(app)
  const host = document.createElement('div')
  try {
    app.mount(host)
    await vi.waitFor(()=>expect(host.querySelector('button[title="评审目录"]')).not.toBeNull())
    expect(host.querySelector('button[data-smart-kind="project"]')?.textContent).toContain('春季展览')
    expect(resolveLibraryLink).toHaveBeenCalledExactlyOnceWith('/personal/review')
    expect(host.textContent).toContain('评审 · 资料')
    expect(Array.from(host.querySelectorAll('.chat-smart-section li'),
      li=>li.textContent)).toEqual(['检查项甲已通过','检查项乙待确认'])
    expect(host.querySelector('[data-smart-error]')?.textContent).toContain(i18n.global.t('smartView.rowValueHint'))
    expect(host.querySelector('[data-smart-warning]')?.textContent).toContain('teal')
    expect(host.textContent).toContain('总量')
    const panel = host.querySelector<HTMLElement>('[data-smart-when="more"]')!
    expect(panel.hidden).toBe(true)
    host.querySelector<HTMLButtonElement>('[data-smart-set="more"]')!.click()
    expect(panel.hidden).toBe(false)
    const count = () => panel.querySelector('[data-smart-aggregate="rows"] strong')?.textContent
    expect(count()).toBe('1')
    const slider = panel.querySelector<HTMLInputElement>('input[type="range"]')!
    const { PROJECT_COLOR_OPTIONS, extractProjectAccent } = await import('@/utils/projectColors')
    const teal = PROJECT_COLOR_OPTIONS.find(option => option.key === 'teal')!
    expect(slider.closest('label')?.style.getPropertyValue('--smart-view-color')).toBe(extractProjectAccent(teal.value))
    slider.value = '4'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(count()).toBe('2')
    expect(host.textContent).not.toContain('gugu-ui')
  } finally { app.unmount() }
})

it('原轮已完成时仍可在卡片答复，投递未知后显示核对提示并移除提交入口', async () => {
  const { createPinia } = await import('pinia')
  const { default: Pane } = await import('@desktop/external-agents/components/SessionDetailPane.vue')
  const host = document.createElement('div')
  const waiting = ref(true)
  const app = createApp(() => h(Pane, {
    detail: {
      id:'test', driverId:'codex', title:'示例', workspace:'personal', state:'completed',
      pendingInteraction:waiting.value ? {
        requestId:'q',deliveryId:'d',kind:'question',title:'需要回答',description:'请选择配色',createdAt:'',
        dynamicQuestion:true,continuation:true,options:[{id:'0',kind:'allow_once',label:'浅蓝'}],
      } : null,
      answerDelivery: waiting.value ? undefined : 'unknown',
      updatedAt:'', messageCount:1, hasPendingInteraction:waiting.value, lastPreview:'',
      messages:[{id:'a',role:'assistant',text:'等待回答',createdAt:''}],
    },draftText:'',send:async()=>false,
  })).use(createPinia()).use(i18n).provide(mindAccessKey,desktopMindAccess).provide(projectAccessKey,desktopProjectAccess)
  installEnterDirective(app)
  vi.stubGlobal('matchMedia', () => ({matches:false,addEventListener(){},removeEventListener(){}}))
  try {
    app.mount(host)
    await vi.waitFor(()=>expect(host.textContent).toContain('浅蓝'))
    waiting.value=false
    await nextTick()
    expect(host.textContent).not.toContain('浅蓝')
    expect(host.textContent).toMatch(/送达未确认|delivery unconfirmed|到達を確認できません/)
  } finally { app.unmount(); vi.unstubAllGlobals() }
})

it('外部智能体无搜索回执时复用跨行来源胶囊，随后导航仍为普通链接', async () => {
  const message: ExternalMessage = {
    id: 'sources', role: 'assistant', createdAt: '',
    text: '**来源**：\n[报道](https://example.test/a)｜[分析](https://example.test/b)\n另见 [目录](https://example.test/index)',
  }
  const host = document.createElement('div')
  const app = createApp(() => h(ExternalReply, { message, hasFollowingMessage: false }))
    .use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  try {
    app.mount(host)
    await nextTick()
    expect([...host.querySelectorAll('.chat-source-pill')].map(a => a.textContent)).toEqual(['报道', '分析'])
    expect(host.querySelector('a:not(.chat-source-pill)')?.textContent).toBe('目录')
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})
