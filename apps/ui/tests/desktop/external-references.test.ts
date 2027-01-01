// @vitest-environment jsdom
import { nativeDrivers } from '@gugu/external-agents/contracts'
import { expect, it, vi } from 'vitest'
import { suggestReferences, turnReferences } from '@desktop/external-agents/utils/turnReferences'

vi.mock('@desktop/bridge/bridge', () => ({ desktopData: {
  projectDetails: async () => ({ name: '计划', stages: [], internal: '未选中' }),
  calendar: async () => [{ id: 2, title: '会议', description: '议程' }],
  notes: async () => [{ id: 3, contentMd: '正文' }, { id: 4, contentMd: '未选中' }],
  canvasNoteLocation: async () => ({ canvasId: 8 }),
  canvasItems: async () => [{ nodeId: 3, node: { kind: 'canvas_note', contentMd: '便签内容' } }],
} }))
vi.mock('@desktop/search/access', () => ({ desktopSearchAccess: {
  query: async () => ({ groups: ['note', 'canvas_note', 'client'].map(type => ({
    type, items: [{ id: '3', title: '同名' }],
  })) }),
} }))

it('同名笔记和便签按类型分别读取，只发送选中的资料，文件保留受控引用', async () => {
  const hits = await suggestReferences('同名', new AbortController().signal)
  expect(hits.map(hit => hit.type)).toEqual(['note', 'canvas_note'])
  const { files, suffix } = await turnReferences([
    ...hits, { type: 'project', id: 1, label: '计划' }, { type: 'event', id: 2, label: '会议' },
    { type: 'file', id: 'personal/a.md', label: 'a.md' },
  ])
  expect(files).toEqual(['library:personal/a.md'])
  for (const value of ['正文', '便签内容', '计划', '议程']) expect(suffix).toContain(value)
  expect(suffix).not.toContain('未选中')
  expect(await turnReferences([])).toEqual({ files: [], suffix: '' })
})

it('失效对象和裸路径阻止提交，不静默丢失上下文', async () => {
  await expect(turnReferences([{ type: 'note', id: 9, label: '已删除' }])).rejects.toThrow()
  await expect(turnReferences([{ type: 'file', id: '/a.md', label: '文件' }])).rejects.toThrow()
})

import { createApp, h, nextTick, ref } from 'vue'
import { createPinia } from 'pinia'
import { i18n } from '@/i18n'
import type { ExternalMessage } from '@desktop/external-agents/types'
import { installEnterDirective } from '@/directives/enter'
import Pane from '@desktop/external-agents/components/SessionDetailPane.vue'
import ExternalComposer from '@desktop/external-agents/components/ExternalComposer.vue'
import type { Editor } from '@tiptap/core'

vi.mock('@/interaction/runtime/vue', async original => ({ ...await original<object>(), useRuntimeAction: () => {} }))
vi.mock('@/services/mindAccess', () => ({ useMindAccess: () => ({}) }))
vi.mock('@/api/projects', () => ({ useProjectAccess: () => ({}) }))
vi.mock('@desktop/account/agent-model-transport', () => ({
  requestDesktopAuxiliaryModel: async () => ({ items: [], voiceAvailable: false }),
}))

it.each(['codex', 'antigravity', 'workbuddy', 'dsh'] as const)('%s 可以用共享菜单选择引用并发送正文', async driverId => {
  const host = document.createElement('div')
  document.body.append(host)
  const draft = ref('')
  const send = vi.fn(async () => false)
  const app = createApp(() => h(ExternalComposer, {
    detail: {
      id: 'sample', driverId, title: '测试', workspace: 'personal', state: 'idle',
      updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [], pendingInteraction: null,
    },
    canConfigure: true, canSend: true, busy: false, draft: draft.value,
    onDraft: (value: string) => { draft.value = value }, send,
  })).use(createPinia()).use(i18n)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  try {
    app.mount(host)
    await vi.waitFor(() => expect(host.querySelector('.ProseMirror')).toBeTruthy())
    const element = host.querySelector('.ProseMirror') as HTMLElement & { editor: Editor }
    element.editor.view.setProps({ handleScrollToSelection: () => true })
    const enter = () => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    element.editor.commands.insertContent('/ref')
    await vi.waitFor(() => expect(host.querySelector('[role=option]')?.textContent).toContain('/reference'))
    enter()
    await vi.waitFor(() => expect(draft.value).toBe('@'))
    element.editor.commands.insertContent('readme')
    await vi.waitFor(() => expect(document.querySelectorAll('[role=listbox] button[title="同名"]')).toHaveLength(2))
    element.focus()
    for (const position of [3, 2]) {
      element.editor.commands.setTextSelection(position)
      document.dispatchEvent(new Event('selectionchange'))
      await nextTick()
      expect(document.querySelectorAll('[role=listbox] button[title="同名"]')).toHaveLength(2)
    }
    enter()
    await vi.waitFor(() => expect(document.querySelectorAll('[role=listbox] button[title]')).toHaveLength(0))
    expect(draft.value.trim()).toBe('@同名')
    enter()
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(send).toHaveBeenCalledWith([], expect.stringContaining('正文'), [])
  } finally { app.unmount(); host.remove(); vi.unstubAllGlobals() }
})

it.each(nativeDrivers)('%s 外部会话上下键只回填已发的本人正文，恢复草稿后 Enter 发送一次', async driverId => {
  const host = document.createElement('div')
  const draft = ref('当前草稿')
  const send = vi.fn(async () => true)
  const messages: ExternalMessage[] = [
    { id: 'one', role: 'user', createdAt: '', text: '第一条' },
    { id: 'two', role: 'user', createdAt: '', text: '第二条\n\n[示例.md]\n附件正文' },
    { id: 'answer', role: 'assistant', createdAt: '', text: '回复' },
    { id: 'report', role: 'user', createdAt: '', text: '协作回报', handoffFrom: { sessionNumber: 8, sessionTitle: '示例', driverId: 'gugu' } },
    { id: 'pending', role: 'user', createdAt: '', text: '未发送', unsent: true },
  ]
  const app = createApp(() => h(Pane, {
    detail: {
      id: 'external', driverId, title: '测试', workspace: 'personal', state: 'completed',
      pendingInteraction: null, updatedAt: '', messageCount: messages.length, hasPendingInteraction: false, lastPreview: '', messages,
    },
    draftText: draft.value, 'onUpdate:draftText': (value: string) => { draft.value = value }, canSend: true, send,
  })).use(createPinia()).use(i18n)
  installEnterDirective(app)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  const createRange = document.createRange.bind(document)
  const ranges = vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), {
    getClientRects: () => [new DOMRect(0, 0, 100, 20)],
  }))
  try {
    app.mount(host)
    await vi.waitFor(() => expect(host.querySelector('.chat-prosemirror')).toBeTruthy())
    const editor = host.querySelector<HTMLElement>('.chat-prosemirror')!
    const press = async (key: string) => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      await nextTick()
    }
    await press('ArrowUp')
    expect(editor.textContent).toBe('第二条')
    await press('ArrowUp')
    expect(editor.textContent).toBe('第一条')
    await press('ArrowDown')
    expect(editor.textContent).toBe('第二条')
    await press('ArrowDown')
    expect(editor.textContent).toBe('当前草稿')
    expect(send).not.toHaveBeenCalled()
    await press('Enter')
    await vi.waitFor(() => expect(send.mock.calls).toEqual([[[], '当前草稿', []]]))
  } finally {
    app.unmount()
    ranges.mockRestore()
    vi.unstubAllGlobals()
  }
})
