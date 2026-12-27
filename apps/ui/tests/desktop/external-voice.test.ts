// @vitest-environment jsdom
import { createApp, h, ref } from 'vue'
import { createPinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import ExternalComposer from '@desktop/external-agents/components/ExternalComposer.vue'
import type { ExternalSessionDetail } from '@desktop/external-agents/types'

vi.mock('@/interaction/runtime/vue', async original => ({ ...await original<object>(), useRuntimeAction: () => {} }))
vi.mock('@/services/mindAccess', () => ({ useMindAccess: () => ({}) }))
vi.mock('@/api/projects', () => ({ useProjectAccess: () => ({}) }))
const availability = vi.hoisted(() => vi.fn())
const stage = vi.hoisted(() => vi.fn())
const remove = vi.hoisted(() => vi.fn())
vi.mock('@desktop/shell/agent-attachment-transport', () => ({
  hasDesktopAgentAttachmentBridge: () => true,
  uploadDesktopAgentAttachment: stage, deleteDesktopDraftAttachment: remove,
}))
vi.mock('@desktop/account/agent-model-transport', () => ({
  requestDesktopAuxiliaryModel: availability,
}))
vi.mock('@desktop/shell/voice-recording', () => ({ encodeVoiceRecording: async (file: File) => file }))

it.each(['antigravity', 'codex', 'workbuddy', 'dsh'] as const)('%s 录音取消不上传，确认后仅发送草稿和转写文字', async driverId => {
  vi.clearAllMocks()
  const host = document.createElement('div')
  const send = vi.fn(async () => false)
  const busy = ref(false)
  const draft = ref('已有草稿')
  const detail: ExternalSessionDetail = {
    id: 'sample', driverId, title: '测试', workspace: 'personal', state: 'idle',
    updatedAt: '', messageCount: 0, hasPendingInteraction: false, lastPreview: '', messages: [], pendingInteraction: null,
  }
  const app = createApp(() => h(ExternalComposer, {
    detail, canConfigure: true, canSend: !busy.value, busy: busy.value, draft: draft.value, onDraft: (value: string) => { draft.value = value }, send,
  })).use(createPinia()).use(i18n)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('navigator', { userAgent: 'jsdom', platform: 'test', vendor: '', mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } })
  vi.stubGlobal('MediaRecorder', class {
    static isTypeSupported() { return false }
    ondataavailable?: (event: { data: Blob }) => void
    onstop?: () => void
    start() {}
    stop() {
      this.ondataavailable?.({ data: new Blob(['合成音频']) })
      this.onstop?.()
    }
  })
  availability.mockResolvedValue({ items: [], voiceAvailable: false })
  let finish!: () => void
  stage.mockImplementation(() => new Promise(resolve => {
    finish = () => resolve({ attach_id: 'tmp', transcript: '测试语音' })
  }))
  const button = (key: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.global.t(key)}"]`)
  try {
    app.mount(host)
    await vi.waitFor(() => expect(availability).toHaveBeenCalled())
    expect(button('chat.voiceInput')).toBeNull()
    availability.mockResolvedValue({ items: [], voiceAvailable: true })
    window.dispatchEvent(new Event('gugu-model-settings-changed'))
    for (const action of ['chat.cancel', 'chat.sendRecording']) {
      await vi.waitFor(() => expect(button('chat.voiceInput')).toBeTruthy())
      button('chat.voiceInput')!.click()
      await vi.waitFor(() => expect(button('chat.sendRecording')).toBeTruthy())
      button(action)!.click()
      if (action === 'chat.cancel') expect(stage).not.toHaveBeenCalled()
    }
    await vi.waitFor(() => expect(button('chat.voiceInput')?.disabled).toBe(true))
    expect(host.textContent).not.toContain(i18n.global.t('common.status.processing'))
    expect(stage).toHaveBeenCalledOnce()
    finish()
    await vi.waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith([], '已有草稿\n测试语音', []))
    expect(remove).toHaveBeenCalledWith('tmp')
    busy.value = true
    await vi.waitFor(() => expect(button('chat.voiceInput')?.disabled).toBe(false))
    button('chat.voiceInput')!.click()
    await vi.waitFor(() => expect(button('chat.sendRecording')).toBeTruthy())
    button('chat.sendRecording')!.click()
    await vi.waitFor(() => expect(stage).toHaveBeenCalledTimes(2))
    busy.value = false
    finish()
    await vi.waitFor(() => expect(draft.value).toBe('已有草稿\n测试语音\n测试语音'))
    expect(send).toHaveBeenCalledOnce()
    availability.mockResolvedValue({ items: [], voiceAvailable: false })
    window.dispatchEvent(new Event('gugu-model-settings-changed'))
    await vi.waitFor(() => expect(button('chat.voiceInput')).toBeNull())
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
  }
})
