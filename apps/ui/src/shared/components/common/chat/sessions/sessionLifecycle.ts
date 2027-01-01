import type { ChatSession } from '../chatTypes'
import { nextTick, onScopeDispose, watch, type InjectionKey, type Ref } from 'vue'
import type { SessionLoadOutcome } from './useChatSessions'

// 内嵌聊天随智能体页缓存，离页期间不能消费全局选区或标记已读。
export const chatPageActiveKey: InjectionKey<Readonly<Ref<boolean>>> = Symbol('chatPageActive')

/** 等待目标会话正在进行的首次加载/布局结算结束；会话切走时也解除等待。 */
export function waitForSessionSettlement(
  sessionId: Readonly<Ref<number | null>>,
  sessionSettling: Readonly<Ref<boolean>>,
  targetSessionId: number,
): Promise<void> {
  if (sessionId.value !== targetSessionId || !sessionSettling.value) return Promise.resolve()

  return new Promise((resolve) => {
    const stop = watch([sessionId, sessionSettling], ([currentId, settling]) => {
      if (currentId !== targetSessionId || !settling) {
        stop()
        resolve()
      }
    }, { flush: 'sync' })

    if (sessionId.value !== targetSessionId || !sessionSettling.value) {
      stop()
      resolve()
    }
  })
}

export type SidebarPhase = NonNullable<ChatSession['executionPhase']>
export const sidebarPhaseKey: InjectionKey<(id: number, phase: SidebarPhase) => void> = Symbol('sidebarPhase')
export const sessionDraftKey: InjectionKey<(id: number, text: string) => void> = Symbol('sessionDraft')

export function sidebarPhase(session: Pick<ChatSession, 'executionPhase' | 'isRunning'>): SidebarPhase {
  return session.executionPhase ?? (session.isRunning ? 'running' : 'idle')
}

// 首次通知确定刷新时间，流式增量不重置计时。读取期间的变化合并为一次补读。
export function useSessionListRefresh(refresh: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let dirty = false
  let disposed = false
  function schedule() {
    if (disposed) return
    dirty = true
    if (timer !== undefined) return
    timer = setTimeout(async () => {
      dirty = false
      try {
        await refresh()
      } finally {
        timer = undefined
        if (dirty) schedule()
      }
    }, 160)
  }
  onScopeDispose(() => {
    disposed = true
    clearTimeout(timer)
  })
  return schedule
}

// 侧栏读取执行阶段，发送队列读取布尔值。两者必须在同一次更新中对齐。
export function setSidebarPhase(session: ChatSession, phase: NonNullable<ChatSession['executionPhase']>) {
  session.executionPhase = phase
  session.isRunning = phase === 'running'
}

export interface SidebarRunStatus {
  runId: string
  running: boolean
}

/** 已切换到新 Run 的会话忽略旧流迟到的开始或结束事件。 */
export function acceptsSidebarRunStatus(previous: SidebarRunStatus | undefined, next: SidebarRunStatus, fromUserEvents: boolean): boolean {
  if (!next.running) return previous?.runId === next.runId
  return fromUserEvents || !previous?.running || previous.runId === next.runId
}

interface StartupSessionRestoreOptions {
  loadSession: () => Promise<SessionLoadOutcome>
  onUnavailable: () => void
  onFailure: () => void
}

/** 启动恢复被用户后续操作取代时，不得把新会话重置成默认问候。 */
export async function restoreStartupSession(options: StartupSessionRestoreOptions) {
  const outcome = await options.loadSession()
  if (outcome === 'unavailable') options.onUnavailable()
  else if (outcome === 'failed') options.onFailure()
}

/** 当前虚拟窗口中仍未完成 Markdown/Mermaid 展示准备的消息气泡。 */
export function hasPendingMessageMarkdown(element: HTMLElement): boolean {
  const bubbles = element.querySelectorAll<HTMLElement>(
    '.msg-virtual-row .msg-bubble.md-body, .msg-virtual-row .msg-bubble.user-md',
  )
  return [...bubbles].some(bubble =>
    bubble.querySelector<HTMLElement>('.md-view')?.dataset.mermaidReady !== 'true',
  )
}
export interface SessionScrollAnchor {
  messageKey: string
  offset: number
}

/** 外部会话由智能体页持有阅读位置，列表随会话重新挂载。 */
export const externalScrollKey: InjectionKey<{
  get(key: string): SessionScrollAnchor | null | undefined
  set(key: string, anchor: SessionScrollAnchor | null): void
}> = Symbol('externalScroll')

export async function waitForMessageLayout(
  currentElement: () => HTMLElement | null,
  correctAnchor: () => boolean,
) {
  let previous = ''
  let stableFrames = 0
  // 首次打开会话时，当前虚拟窗口内的 MarkdownView 会异步解析 Mermaid。
  // 等待 SVG 和虚拟行尺寸稳定后再结束校验，贴底由公共列表在布局变化时处理。
  for (let i = 0; i < 180; i += 1) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await nextTick()
    const el = currentElement()
    if (!el) return
    if (!el.clientHeight) continue
    if (correctAnchor()) {
      previous = ''
      stableFrames = 0
      continue
    }
    const current = `${el.scrollHeight}:${el.clientHeight}:${el.scrollTop}`
    const markdownPending = hasPendingMessageMarkdown(el)
    if (!markdownPending && current === previous) {
      stableFrames += 1
      if (stableFrames >= 2) return
    } else {
      stableFrames = 0
      previous = current
    }
  }
}
