// @vitest-environment jsdom
import { createPinia } from 'pinia'
import { projectAccessKey } from '@/api/projects'
import { desktopProjectAccess } from '@desktop/projects/access'
import { mindAccessKey } from '@/services/mindAccess'
import { desktopMindAccess } from '@desktop/mind/access'
import { effectScope } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { createExternalClient } from '@desktop/external-agents/client'
import { useExternalAgents } from '@desktop/external-agents/composables/useExternalAgents'
import { createGuguConnection } from '@desktop/external-agents/guguService'
import type { ExternalSessionDetail } from '@desktop/external-agents/types'

vi.mock('@desktop/external-agents/guguService', async importOriginal => ({
  ...await importOriginal<typeof import('@desktop/external-agents/guguService')>(),
  listRealGuguSessions: async () => [],
}))

const rows: ExternalSessionDetail[] = (['codex', 'antigravity', 'dsh', 'workbuddy'] as const).map(driverId => ({
  id: driverId, driverId, title: '同名会话', workspace: 'personal', state: 'idle',
  updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [], pendingInteraction: null,
}))
const scopes = new Set<ReturnType<typeof effectScope>>()
function open() {
  const scope = effectScope()
  scopes.add(scope)
  const detail = vi.fn(async ({ id }: {id: string}) => rows.find(row => row.id === id)!)
  const agents = scope.run(() => useExternalAgents({
    ...createExternalClient(), detail, list: async () => rows, subscribe: undefined,
  }))!
  agents.sessions.value = rows
  agents.connections.value = rows.map(row => ({...createGuguConnection(), driverId:row.driverId}))
  return { agents, detail, scope }
}
afterEach(() => {
  scopes.forEach(scope => scope.stop())
  scopes.clear()
  localStorage.clear()
  vi.clearAllMocks()
})

it('同名外部会话分别保存文字，重新挂载后打开上次仍有输入的会话，手动清空后不复活', async () => {
  const { agents, scope } = open()
  for (const row of rows) {
    await agents.selectSession(row.id)
    expect(agents.draftText.value).toBe('')
    agents.draftText.value = '草稿\n' + row.id
  }
  scope.stop()
  const next = open()
  await next.agents.loadInitial()
  expect(next.agents.selectedSessionId.value).toBe('workbuddy')
  for (const row of rows) {
    await next.agents.selectSession(row.id)
    expect(next.agents.draftText.value).toBe('草稿\n' + row.id)
    next.agents.draftText.value = ''
  }
  next.scope.stop()
  const reloaded = open()
  await reloaded.agents.selectSession('workbuddy')
  expect(reloaded.agents.draftText.value).toBe('')
})

it.each([true,false])('发送期间切换会话，回执只影响原草稿，成功 %s', async success => {
  const {agents,detail,scope} = open()
  await agents.selectSession('codex')
  agents.draftText.value = '第一条'
  agents.drafts.patch('codex', { attachments: [{ attach_id: 'late', name: 'test.txt' }] })
  const request = Promise.withResolvers<ExternalSessionDetail>()
  detail.mockReturnValueOnce(request.promise)
  const sending = agents.sendCurrentMessage([], '第一条', [])
  await agents.selectSession('dsh')
  agents.draftText.value = '第二条'
  if (success) request.resolve(rows[0]!)
  else request.reject(new Error())
  expect(await sending).toBe(success)
  expect(agents.draftText.value).toBe('第二条')
  scope.stop()
  const next = open()
  await next.agents.selectSession('codex')
  expect(next.agents.draftText.value).toBe(success ? '' : '第一条')
  expect(next.agents.drafts.read('codex')?.attachments[0]?.attach_id).toBe(success ? undefined : 'late')
})

const transport = vi.hoisted(() => ({
  uploadDesktopAgentAttachment: vi.fn(),
  downloadDesktopAgentAttachment: vi.fn(),
  deleteDesktopDraftAttachment: vi.fn(async () => null),
  hasDesktopAgentAttachmentBridge: () => false,
}))
vi.mock('@desktop/shell/agent-attachment-transport', () => transport)
vi.mock('@/components/common/chat/composer/ChatComposer.vue', () => ({
  default: {
    props: ['pendingAtt', 'references', 'onFilePicked', 'onSend', 'attUploading', 'sendDisabled'],
    emits: ['update:references'],
    template: `<div>
      <input type="file" @change="onFilePicked" />
      <button :disabled="attUploading || sendDisabled" @click="onSend()">发送</button>
      <button @click="$emit('update:references', [{type: 'folder', label: '资料', id: 'drop-folder'}])">引用</button>
      <span v-for="f in pendingAtt">{{ f.name }}</span>
      <span v-for="r in references">{{ r.label }}</span>
    </div>`,
  },
}))

it('仅附件也能恢复，重新挂载后发送本机暂存正文和文件夹引用，读取失败不丢附件', async () => {
  const { File: NativeFile } = await import('node:buffer')
  vi.stubGlobal('File', NativeFile)
  const file = new NativeFile(['附件正文'], 'sample.md', { type: 'text/markdown' })
  transport.uploadDesktopAgentAttachment.mockResolvedValue({ attach_id: 'sample', ext: 'md', size: file.size })
  transport.downloadDesktopAgentAttachment.mockRejectedValueOnce(new Error()).mockResolvedValue({ blob: file })
  const { createApp, h, nextTick } = await import('vue')
  const { i18n } = await import('@/i18n')
  const { externalDraftKey } = await import('@desktop/external-agents/composables/useExternalDrafts')
  const { default: ExternalComposer } = await import('@desktop/external-agents/components/ExternalComposer.vue')
  async function mount() {
    const { agents, detail, scope } = open()
    await agents.selectSession('codex')
    const host = document.createElement('div')
    const app = createApp(() => h(ExternalComposer, {
      detail: rows[0]!, draft: agents.draftText.value, canConfigure: true, canSend: true, busy: false,
      send: agents.sendCurrentMessage,
    })).use(createPinia()).use(i18n).provide(mindAccessKey, desktopMindAccess).provide(projectAccessKey, desktopProjectAccess).provide(externalDraftKey, agents.drafts)
    app.mount(host)
    return { host, agents, detail, close() { app.unmount(); scope.stop() } }
  }
  try {
    const first = await mount()
    const input = first.host.querySelector('input')!
    Object.defineProperty(input, 'files', { value: [file] })
    input.dispatchEvent(new Event('change'))
    await vi.waitFor(() => expect(first.host.textContent).toContain('sample.md'))
    first.close()
    expect(transport.deleteDesktopDraftAttachment).not.toHaveBeenCalled()
    expect(localStorage.getItem('gugu-external-agent-drafts')).not.toContain('附件正文')
    const failed = await mount()
    await vi.waitFor(() => expect(failed.host.querySelector('button')!.disabled).toBe(false))
    expect(failed.host.textContent).toContain('sample.md')
    failed.host.querySelector('button')!.click()
    expect(failed.detail).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'send' }))
    failed.agents.draftText.value = '@资料'
    failed.host.querySelectorAll('button')[1]!.click()
    await nextTick()
    failed.close()
    const restored = await mount()
    await vi.waitFor(() => expect(restored.host.querySelector('button')!.disabled).toBe(false))
    expect(restored.host.textContent).toContain('资料')
    restored.host.querySelector('button')!.click()
    await vi.waitFor(() => expect(restored.detail).toHaveBeenCalledWith(expect.objectContaining({
      action: 'send', text: '@资料\n\n[sample.md]\n附件正文', references: ['drop-folder'],
    })))
    expect(transport.deleteDesktopDraftAttachment).toHaveBeenCalledWith('sample')
    await vi.waitFor(() => expect(restored.host.textContent).not.toContain('sample.md'))
    expect(restored.agents.drafts.read('codex')).toBeUndefined()
    restored.close()
  } finally { vi.unstubAllGlobals() }
})
