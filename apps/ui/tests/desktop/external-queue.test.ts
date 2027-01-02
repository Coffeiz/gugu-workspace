// @vitest-environment jsdom
import { createApp, effectScope, h, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import { createGuguConnection } from '@desktop/external-agents/guguService'
import { createExternalClient } from '@desktop/external-agents/client'
import { useExternalAgents } from '@desktop/external-agents/composables/useExternalAgents'
import ExternalQueue from '@desktop/external-agents/components/ExternalQueue.vue'
import type { ExternalSessionDetail } from '@desktop/external-agents/types'

const queueTakeMock = vi.hoisted(() => vi.fn(async () => ({ text: '下一轮', files: [], references: [] })))
vi.mock('@desktop/external-agents/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@desktop/external-agents/client')>()
  return {
    ...actual,
    createExternalClient: () => ({
      ...actual.createExternalClient(),
      queueTake: queueTakeMock,
    }),
  }
})

const session: ExternalSessionDetail = {
  id: 'sample', sessionNumber: 2147483650, driverId: 'codex', title: '测试', workspace: 'personal', state: 'running',
  updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [], pendingInteraction: null,
  steerDelivery: 'current', queue: [{key: 2, version: 1, clientId: 'client', text: '下一轮', attachments: 1}],
}

it('运行中发送只加入队列，保持当前运行和消息列表不变', async () => {
  const scope = effectScope()
  const detail = vi.fn().mockResolvedValue(session)
  const agents = scope.run(() => useExternalAgents({...createExternalClient(),detail}))!
  try {
    agents.selectedSessionId.value = session.id
    agents.selectedDetail.value = {...session,queue:[]}
    agents.connections.value = [{ ...createGuguConnection(), driverId: 'codex' }]
    agents.draftText.value = '下一轮'
    expect(await agents.sendCurrentMessage([], '下一轮', [])).toBe(true)
    expect(detail).toHaveBeenCalledWith(expect.objectContaining({action:'send',enqueue:true,text:'下一轮'}))
    expect(agents.selectedDetail.value).toMatchObject({state:'running',messages:[],queue:session.queue})
    expect(agents.draftText.value).toBe('')
  } finally { scope.stop() }
})

it('队列点击编辑通过取回接口回到输入框，按能力展示追加操作，暂停后可恢复', async () => {
  const host = document.createElement('div')
  const change = vi.fn(async () => true)
  const onEditToComposer = vi.fn()
  const app = createApp(() => h(ExternalQueue, { detail: session, change, onEditToComposer })).use(i18n)
  try {
    app.mount(host)
    const buttons = () => [...host.querySelectorAll('button')].filter(b => b.textContent?.trim())
    expect(host.textContent).toContain('下一轮')
    buttons()[0]!.click()
    await nextTick()
    expect(change).toHaveBeenCalledWith('sample',{kind:'steer',key:2,version:1,delivery:'current'})
    await vi.waitFor(() => expect(buttons()).toHaveLength(2))
    buttons()[1]!.click()
    await vi.waitFor(() => expect(queueTakeMock).toHaveBeenCalledWith('sample', 2, 1))
    await vi.waitFor(() => expect(onEditToComposer).toHaveBeenCalledWith({ text: '下一轮', files: [], references: [] }))
  } finally { app.unmount() }
  const paused = createApp(() => h(ExternalQueue, {detail: {...session,driverId:'dsh',steerDelivery:undefined,queuePaused:true},change})).use(i18n)
  try {
    paused.mount(host)
    const buttons = [...host.querySelectorAll('button')].filter(b => b.textContent?.trim())
    expect(buttons).toHaveLength(1)
  } finally { paused.unmount() }
})
