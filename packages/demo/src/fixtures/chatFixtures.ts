import { provide } from 'vue'
import {
  chatAttachmentImageKey, chatBillingUrlKey, chatCalendarEventsKey, chatCitationSiteKey, chatCommandCatalogKey,
  chatModelCatalogKey, chatSubagentSnapshotKey, chatToolDetailsKey,
} from '@/components/common/chat/messages/chatPresentationAccess'
import type { ApprovalAccess } from '@/components/common/chat/sessions/useSessionApproval'
import type { ChatSessionAccess, ChatGreetingAccess } from '@/components/common/chat/sessions/useChatSession'
import type { ChatImAccess } from '@/components/common/chat/im/useChatImConnect'
import { getDemoLocale, previewText, demoI18n } from '../i18n'
import { demoEventDate } from './workspaceFixtures'
import { workflowPace } from '../motion/pace'

// 官网预览用的只读会话数据：展示真实 guguchat 界面，不连接任何后端。
const base = Date.parse('2026-12-04T02:00:00.000Z')
const at = (minutes: number) => new Date(base + minutes * 60_000).toISOString()

type Turn = { role: 'user' | 'assistant'; content: string; minutes: number }

/** 每个会话一份对话，切会话时看到的是对应内容，而不是同一段反复出现。 */
const histories: Record<number, Turn[]> = {
  1: [
    { role: 'user', minutes: -18, content: 'chat.brandPrompt' },
    {
      role: 'assistant', minutes: -17,
      content: 'chat.brandReply',
    },
    { role: 'user', minutes: -9, content: 'chat.calendarPrompt' },
    { role: 'assistant', minutes: -8, content: 'chat.calendarReply' },
  ],
  2: [
    { role: 'user', minutes: -95, content: 'chat.planningPrompt' },
    {
      role: 'assistant', minutes: -94,
      content: 'chat.planningReply',
    },
    { role: 'user', minutes: -45, content: 'chat.pausePrompt' },
    { role: 'assistant', minutes: -44, content: 'chat.pauseReply' },
  ],
  3: [
    { role: 'user', minutes: -200, content: 'chat.websitePrompt' },
    {
      role: 'assistant', minutes: -199,
      content: 'chat.websiteReply',
    },
    { role: 'user', minutes: -150, content: 'chat.priorityPrompt' },
    { role: 'assistant', minutes: -149, content: 'chat.priorityReply' },
  ],
  4: [
    { role: 'user', minutes: -60, content: 'chat.feedbackPrompt' },
    {
      role: 'assistant', minutes: -59,
      content: 'chat.feedbackReply',
    },
  ],
  5: [
    { role: 'user', minutes: -40, content: 'chat.deliveryPrompt' },
    { role: 'assistant', minutes: -39, content: 'chat.deliveryReply' },
    { role: 'user', minutes: -15, content: 'chat.pdfPrompt' },
    { role: 'assistant', minutes: -14, content: 'chat.pdfReply' },
  ],
  6: [
    { role: 'user', minutes: -120, content: 'chat.weekendPrompt' },
    { role: 'assistant', minutes: -119, content: 'chat.weekendReply' },
  ],
}

function toMessages(session: number) {
  const turns = histories[session] ?? histories[1]
  return turns.map((turn, index) => ({
    id: session * 100 + index + 1,
    role: turn.role,
    content: previewText(turn.content),
    createdAt: at(turn.minutes),
  }))
}

const emptyStream = () => new ReadableStream<Uint8Array>({ start(controller) { controller.close() } })

/**
 * 演示脚本的回调：工具调用成功的那一刻，演示循环去改真实数据（看板卡片换列）。
 * 挂在夹具上而不是组件里，是因为「什么时候算改完」由这段流说了算。
 */
type DemoTool = 'create_event' | 'update_project'
export const demoChatHooks: { onToolSuccess?: (tool: DemoTool, date: string) => void | Promise<void> } = {}

const encoder = new TextEncoder()
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

// 与上游 @gugu/agent/chat-sse 的帧编码保持一致（data: {json}\n\n）。
// 这里直接内联：官网只依赖上游 apps/ui 的源码，不额外引入核心包，构建期解析不到它的子路径。
const encodeEvent = (event: object) => `data: ${JSON.stringify(event)}\n\n`

/**
 * 演示用的脚本化回复：整条链路都是真的——真实输入区、真实发送、真实 SSE 解析、真实消息行与工具卡，
 * 只有后端换成一段固定时间线。事件结构与工具名都取自上游协议（session_id / round_start /
 * display_event / done），所以工具卡、状态行、正文流式效果都是上游组件自己画出来的。
 * 两条本地演示指令分别走 create_event 与 update_project；
 * 两个工具名与文案都取自上游真实工具表（packages/core/src/agent/sessions/tool-labels.ts）。
 * 每轮 id 递增：第二轮如果沿用同一组 id，消息列表会按 id 覆盖掉第一轮的工具卡与回复。
 */
function demoEventLabel(date: string, locale = getDemoLocale()) {
  return new Intl.DateTimeFormat(locale, {
    month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(date + 'T15:00'))
}

export const DEMO_REVIEW_DATE = demoEventDate()

export function demoCommands() {
  const t = demoI18n.global.t
  const project = previewText('project.brand')
  const eventTitle = t('site.home.demo.eventTitle', { project })
  const dateLabel = demoEventLabel(DEMO_REVIEW_DATE)
  const deadlineLabel = new Intl.DateTimeFormat(getDemoLocale(), { month: 'long', day: 'numeric' })
    .format(new Date(DEMO_REVIEW_DATE + 'T12:00'))
  return {
    eventTitle,
    schedule: {
      sentence: t('site.home.demo.schedule', { event: eventTitle }),
      reply: t('site.home.demo.scheduled', { event: eventTitle, date: dateLabel }),
    },
    deadline: {
      sentence: t('site.home.demo.deadline', { project }),
      reply: t('site.home.demo.deadlineSet', { project, date: deadlineLabel }),
    },
  }
}

let runSeq = 0
function scriptedRun(text: string, signal?: AbortSignal): ReadableStream<Uint8Array> {
  const date = DEMO_REVIEW_DATE
  const commands = demoCommands()
  const schedule = text === commands.schedule.sentence
  const review = text.trim().endsWith(demoI18n.global.t('site.home.review.prompt'))
  if (!review && !schedule && text !== commands.deadline.sentence) return emptyStream()
  runSeq += 1
  const seq = runSeq
  const runId = `site-run-${seq}-${Date.now().toString(36)}`
  const roundId = `round-${seq}`
  const startedAt = new Date().toISOString()
  const translate = demoI18n.global.t
  const toolName = review ? 'edit_file' : schedule ? 'create_event' : 'update_project'
  const toolLabel = review ? translate('site.home.review.tool') : translate(schedule ? 'site.home.demo.createEvent' : 'site.home.demo.updateProject')
  const toolInput = review ? { path: previewText('file.brief') } : schedule
    ? { title: commands.eventTitle, date, time: '15:00' }
    : { project: previewText('project.brand'), deadline: date }
  const reply = review ? translate('site.home.review.reply') : schedule ? commands.schedule.reply : commands.deadline.reply
  const toolEvent = (patch: Record<string, unknown>) => ({
    type: 'display_event',
    item: {
      kind: 'tool',
      eventId: `site-tool-${seq}`,
      toolCallId: `site-call-${seq}`,
      toolName,
      toolLabel,
      runId,
      roundId,
      createdAt: startedAt,
      updatedAt: new Date().toISOString(),
      timelineOrder: 1,
      ...patch,
    },
  })
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const push = (event: object) => {
        if (signal?.aborted) return
        controller.enqueue(encoder.encode(encodeEvent(event)))
      }
      push({ type: 'session_id', session_id: 1, run_id: runId, user_message_id: 9000 + seq * 2 })
      push({ type: 'round_start', core_run_id: runId, round_id: roundId })
      push(toolEvent({ toolStatus: 'running', toolInput }))
      await wait(workflowPace.toolRun)
      // 聊天窗被重挂（演示被打断）时上游会中止这条流：中止后不再改数据，也不再往已关闭的流里推帧。
      if (signal?.aborted) {
        try { controller.close() } catch { /* 上游已经关过 */ }
        return
      }
      if (toolName !== 'edit_file') await demoChatHooks.onToolSuccess?.(toolName, date)
      push(toolEvent({
        toolStatus: 'success',
        toolResult: toolInput,
        toolDurationMs: workflowPace.toolRun,
        toolStartedAt: startedAt,
      }))
      await wait(workflowPace.toolReply)
      const eventId = `site-ai-${seq}`
      const messageId = 9001 + seq * 2
      const replyStartedAt = new Date().toISOString()
      const chars = Array.from(reply)
      let partial = ''
      for (let i = 0; i < chars.length; i += 1) {
        if (signal?.aborted) {
          try { controller.close() } catch { /* 上游已经关过 */ }
          return
        }
        partial += chars[i]
        const done = i === chars.length - 1
        push({
          type: 'display_event',
          item: {
            kind: 'assistant',
            eventId,
            messageId,
            text: partial,
            runId,
            roundId,
            createdAt: replyStartedAt,
            ...(done ? { completedAt: new Date().toISOString() } : {}),
            timelineOrder: 2,
          },
        })
        if (!done) await wait(workflowPace.typeCharacter)
      }
      push({ type: 'done', core_run_id: runId, run_id: runId })
      controller.close()
    },
  })
}

/** 网页对话与各 IM 平台会话：带 source 的会话会落到侧栏对应的即时通讯分组下。 */
const sessions = [
  { id: 1, title: 'note.brand', createdAt: at(-18), updatedAt: at(-8) },
  { id: 2, title: 'chat.planning', createdAt: at(-95), updatedAt: at(-44) },
  { id: 3, title: 'project.website', createdAt: at(-200), updatedAt: at(-149) },
  { id: 4, title: 'chat.feedback', source: 'feishu', createdAt: at(-60), updatedAt: at(-59) },
  { id: 5, title: 'chat.delivery', source: 'qq', chatType: 'group', createdAt: at(-40), updatedAt: at(-14) },
  { id: 6, title: 'chat.weekend', source: 'wechat', createdAt: at(-120), updatedAt: at(-119) },
]

export const chatGreeting: ChatGreetingAccess = {
  async prefetch() {},
  read: () => previewText('chat.greeting'),
}

export const chatUiLabels = async () => ({})

/**
 * 模型目录用真实模型 ID：取自上游 apps/ui/src/shared/utils/modelProviders.ts 里各 Provider 的
 * 默认模型，只是样板数据，不连接任何后端。id 与 model 同值，落到菜单的「自定义配置」分组。
 */
const previewModels = ['MiniMax-M3.1-Flash', 'qwen4-max', 'glm-5.3', 'deepseek-flash']

export const chatModelCatalog = {
  selectionKey: 'gugu:site:preview',
  read: async () => null,
  select: async () => undefined,
  list: async () => ({
    defaultId: previewModels[0],
    items: previewModels.map(model => ({ id: model, model })),
  }),
}

export const chatCommands = async () => []
export const chatToolDetails = async () => ({})

/** IM 接入的只读状态：飞书、QQ 已连接，微信未启用；不提供扫码与 Telegram 绑定入口。 */
export const chatImAccess: ChatImAccess = {
  async listBots() {
    return {
      items: [
        { id: 1, platform: 'feishu', enabled: true, connectionState: 'running' },
        { id: 2, platform: 'qq', enabled: true, connectionState: 'running' },
        { id: 3, platform: 'wechat', enabled: false, connectionState: 'disabled' },
      ],
      supported_platforms: ['feishu', 'qq', 'wechat'],
    }
  },
}

export const chatApprovalAccess: ApprovalAccess = async () => ({
  effective_mode: 'auto', effective_scope: 'default', default_mode: 'auto',
  session_mode: null, run_mode: null, version: 'demo',
})

export const chatSessionAccess: ChatSessionAccess = {
  readHistory: async session => ({ messages: toMessages(session), pagination: { hasMore: false } }),
  deleteSession: async () => undefined,
  renameSession: async () => undefined,
  listSessions: async () => sessions.map(session => ({ ...session, title: previewText(session.title) })),
  readPendingQueue: async () => ({ items: [] }),
  readRunState: async () => ({ active: false }),
  queue: {
    replace: async () => undefined,
    patch: async () => undefined,
    claim: async () => ({ claim_token: null }),
    release: async () => undefined,
  },
  run: {
    cancel: async () => ({ outcome: 'cancelled' }),
    readState: async () => ({ status: 'idle' }),
    readHistory: async session => ({ messages: toMessages(session), pagination: { hasMore: false } }),
    createSession: async () => ({ id: 1 }),
    resume: () => emptyStream(),
    send: (input, signal) => scriptedRun(input.text, signal),
  },
}

/** 真实聊天窗口启动时也会读取语音和草稿。演示环境不查询用户数据。 */
export const chatStartup = {
  readVoiceAvailability: async () => ({ available: true }),
  readImportedQueues: async () => ({ queues: [] }),
}

export function provideDemoChat(model?: string) {
  provide(chatModelCatalogKey, model ? { ...chatModelCatalog, read: async () => model } : chatModelCatalog)
  provide(chatCommandCatalogKey, chatCommands)
  provide(chatToolDetailsKey, chatToolDetails)
  provide(chatAttachmentImageKey, async () => new Blob())
  provide(chatCitationSiteKey, async () => ({ name: null }))
  provide(chatCalendarEventsKey, async () => [])
  provide(chatSubagentSnapshotKey, { read: async () => ({}), subscribe: () => () => {} })
  // 上游消息行会读取计费链接；官网样板不涉及真实计费，给空值即可，避免注入缺失告警。
  provide(chatBillingUrlKey, () => undefined)
}
