// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { i18n } from '@/i18n'
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import { renderChatMd } from '@/components/common/gugu-chat/messages/markdown'
import GuguChatMessageRow from '@/components/common/gugu-chat/messages/GuguChatMessageRow.vue'

const fetchProjects = vi.fn()
const fetchUpcomingCalEvents = vi.fn()
const bump = vi.fn()
const { showAppError } = vi.hoisted(() => ({ showAppError: vi.fn() }))
const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand')

vi.mock('@/stores/projects', () => ({
  useProjectStore: () => ({ fetchProjects, fetchUpcomingCalEvents }),
}))
vi.mock('@/stores/live', () => ({
  useLiveStore: () => ({ bump }),
}))
vi.mock('@/stores/ui', () => ({
  useUiStore: () => ({ pendingFileTarget: null }),
}))
vi.mock('@/stores/preview', () => ({
  usePreviewStore: () => ({ open: vi.fn() }),
  isPreviewable: () => false,
}))
vi.mock('@/stores/filesCache', () => ({
  useFilesCacheStore: () => ({ loaded: true, allFiles: [], load: vi.fn() }),
}))
vi.mock('@/composables/mind/useMindRefActions', () => ({ useMindRefActions: () => ({ openMindRef: vi.fn() }) }))
vi.mock('@/composables/core/useAppToast', () => ({ showAppError }))

afterEach(() => {
  if (originalExecCommand) Object.defineProperty(document, 'execCommand', originalExecCommand)
  else Reflect.deleteProperty(document, 'execCommand')
  document.body.replaceChildren()
  vi.useRealTimers()
})

import { useChatActions } from '@/components/common/gugu-chat/messages/useChatActions'

it('智能视图点击走应用内项目和画布导航，外站链接保留浏览器默认行为', () => {
  const push = vi.fn()
  const onOpenObject = vi.fn()
  const { onChatActionClick } = useChatActions({
    router: { push } as never, onOpenObject, onBindPlatform: vi.fn(), onOpenSkill: vi.fn(),
  })
  const buttons = [
    { id: 'external', label: '外部网站', url: 'https://example.test/' },
  ]
  const host = document.createElement('div')
  const app = createApp(GuguChatMessageRow, {
    msg: { id: 1, role: 'ai', text: '', time: '', linkButtons: { message: '入口', buttons } },
    sessionId: 1, isGroupSession: false, interactionAnswerMode: 'composer',
    copiedId: null, voicePlayingId: null, voiceBars: [], onActionClick: onChatActionClick,
  }).use(i18n)
  app.mount(host)
  try {
    const click = (label: string) => {
      const anchor = host.querySelector<HTMLAnchorElement>(`a[aria-label="${label}"]`)!
      const event = new MouseEvent('click', { bubbles: true, cancelable: true })
      anchor.firstElementChild!.dispatchEvent(event)
      return { prevented: event.defaultPrevented, target: anchor.target }
    }
    const action = (kind: string, id: string, canvas = '') => {
      const button = document.createElement('button')
      Object.assign(button.dataset, { smartKind: kind, smartId: id, smartCanvas: canvas })
      button.addEventListener('click', onChatActionClick)
      button.click()
    }
    action('project', '0')
    action('project', '21')
    expect(onOpenObject).toHaveBeenCalledExactlyOnceWith('project', 21)
    action('sticky', '3', '2')
    expect(push).toHaveBeenCalledExactlyOnceWith('/canvases')
    expect(click('外部网站')).toEqual({ prevented: false, target: '_blank' })
  } finally {
    app.unmount()
  }
})

it('扫码按钮仅接受智能视图中的有效平台，原始标签不能注入绑定入口', () => {
  const onBindPlatform = vi.fn()
  const { onChatActionClick } = useChatActions({
    router: { push: vi.fn() } as never, onOpenObject: vi.fn(), onBindPlatform, onOpenSkill: vi.fn(),
  })
  const host = document.createElement('div')
  host.addEventListener('click', onChatActionClick)
  host.innerHTML = renderChatMd(['```gugu-ui','@button(label: "绑定", bind-im: qq)','@button(label: "非法", bind-im: invalid)',
    '```', '', '<button data-smart-bind-im="wechat">伪造按钮</button>'].join('\n'))
  host.querySelectorAll('button').forEach(button => button.click())
  expect(onBindPlatform).toHaveBeenCalledExactlyOnceWith('qq')
})

it('群聊图片使用直接预览，点击图片不触发下载', () => {
  const file = { attach_id: 'synthetic', name: '示例长文件名.jpg', ext: 'jpg', size_bytes: 1024, _thumbUrl: '/thumbnail.jpg' }
  const onOpenFile = vi.fn(), onDownload = vi.fn()
  const host = document.createElement('div')
  const app = createApp(GuguChatMessageRow, {
    msg: { id: 1, role: 'member', text: '', time: '', files: [file] },
    sessionId: 1, isGroupSession: true, interactionAnswerMode: 'composer',
    copiedId: null, voicePlayingId: null, voiceBars: [], onOpenFile, onDownload,
  }).use(i18n)
  app.mount(host)
  try {
    const card = host.querySelector<HTMLButtonElement>('button.msg-image-attachment')!
    expect(card.getAttribute('aria-label')).toBe(file.name)
    expect(card.textContent).not.toContain('.jpg.jpg')
    expect(card.querySelector('img')?.getAttribute('src')).toBe('/thumbnail.jpg')
    card.click()
    expect(onOpenFile).toHaveBeenCalledExactlyOnceWith(file)
    expect(onDownload).not.toHaveBeenCalled()
    expect(host.querySelectorAll('button')).toHaveLength(1)
    expect(onDownload).not.toHaveBeenCalled()
    expect(onOpenFile).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
  }
})

describe('useChatActions 工具完成后的资源刷新', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('咕咕编辑定时任务后 bump scheduled_tasks，当前面板无需手动刷新', async () => {
    const { refreshAfterTools } = useChatActions({
      router: { push: vi.fn() } as never,
      onBindPlatform: vi.fn(),
      onOpenObject: vi.fn(),
      onOpenSkill: vi.fn(),
    })

    await refreshAfterTools(new Set(['update_scheduled_task']))

    expect(bump).toHaveBeenCalledWith('scheduled_tasks')
    expect(fetchProjects).not.toHaveBeenCalled()
    expect(fetchUpcomingCalEvents).not.toHaveBeenCalled()
  })

  it('咕咕创建技能或 MCP 后通知对应管理页重新加载', async () => {
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
    const { refreshAfterTools } = useChatActions({
      router: { push: vi.fn() } as never,
      onBindPlatform: vi.fn(),
      onOpenObject: vi.fn(),
      onOpenSkill: vi.fn(),
    })

    await refreshAfterTools(new Set(['create_skill', 'manage_mcp_servers']))

    expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'gugu:skills-changed' }))
    expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'gugu:mcp-changed' }))
  })

  it.each([false, true])('共享 Markdown 仅在回退复制成功时显示成功（%s）', async success => {
    vi.useFakeTimers()
    showAppError.mockClear()
    const execCommand = vi.fn(() => success)
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand })
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(MarkdownView, { html: renderChatMd('~~~ts\n  const value = 1\n~~~'), chat: true }).use(i18n)
    app.mount(host)
    try {
      const button = host.querySelector<HTMLButtonElement>('.md-copy-btn')!
      button.click()
      await nextTick()
      expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy')
      expect(showAppError).toHaveBeenCalledTimes(success ? 0 : 1)
      expect(button.textContent).toBe(success ? `${i18n.global.t('chatUi.copied')} ✓` : i18n.global.t('chatUi.copy'))
      expect(document.querySelector('textarea')).toBeNull()
      await vi.advanceTimersByTimeAsync(1200)
      expect(button.textContent).toBe(i18n.global.t('chatUi.copy'))
    } finally {
      app.unmount()
    }
  })
})
