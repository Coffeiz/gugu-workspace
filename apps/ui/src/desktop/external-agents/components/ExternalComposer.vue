<script setup lang="ts">
import { nativeProviders, normalizeApprovalMode, type ApprovalMode } from '@gugu/external-agents/contracts'
import { computed, inject, ref, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { selectionDraftEvent, type SelectionDraft } from '@/components/common/selection/selectionDraft'
import { useI18n } from 'vue-i18n'
import ChatComposer from '@/components/common/chat/composer/ChatComposer.vue'
import { openPreviewLightbox } from '@/composables/shared/usePreviewLightbox'
import ChatModelPicker from '@/components/common/chat/composer/ChatModelPicker.vue'
import { useVoiceAvailability } from '@/components/common/chat/composer/useVoiceAvailability'
import { useChatAttachments } from '@/components/common/chat/composer/useChatAttachments'
import { buildThinkingOptions } from '@/utils/llmThinkingOptions'
import { showAppError } from '@/composables/core/useAppToast'
import { readVoiceAvailability, transcribeDesktopRecording } from '../../shell/voice-input'
import { externalDraftKey } from '../composables/useExternalDrafts'
import { uploadDesktopAgentAttachment, downloadDesktopAgentAttachment, deleteDesktopDraftAttachment } from '../../shell/agent-attachment-transport'
import { useDesktopReference, referenceDroppedFile } from '../../shell/droppedReference'
import type { ChatReference } from '@/components/common/chat/chatTypes'
import { suggestReferences, turnReferences } from '../utils/turnReferences'
import { groupModelOptions, modelChoices } from '../utils/modelGroups'
import { local, label } from '../utils/locale'
import type { ChatFile } from '@/components/common/chat/chatTypes'
import type { ExternalSessionDetail, MediaContent, ModelChoice } from '../types'

const props = defineProps<{
  detail: ExternalSessionDetail
  draft: string
  canConfigure: boolean
  savingPreference?: boolean
  canSend: boolean
  busy: boolean
  send: (files: MediaContent[], text: string, references: string[], steer?: boolean) => Promise<boolean>
}>()
const emit = defineEmits<{
  draft: [text: string]
  files: [pending: boolean]
  model: [id: string, effort?: string]
  toggle: [mode?: ApprovalMode]
  cancel: []
}>()
const { t } = useI18n()
const provider = computed(() => props.detail.driverId === 'gugu' ? undefined : nativeProviders[props.detail.driverId])
const models = computed(() => props.detail.models ?? [])
const selected = computed(() => models.value.find((m) => m.id === props.detail.selectedModelId))
const family = (m: ModelChoice) => m.family || m.id
const variants = computed(() => models.value.filter((m) => selected.value && family(m) === family(selected.value)))
const choices = computed(() => modelChoices(models.value))
const modelGroups = computed(() => groupModelOptions(choices.value))
const levels = computed(() => {
  const active = selected.value
  if (!active) return []
  if (provider.value?.effort === 'config') {
    const known = buildThinkingOptions({ reasoning_efforts: active.efforts }, t)
    return (active.efforts ?? []).map(value => known.find(o => o.value === value)
      ?? { value, label: value === 'off' ? t('profileByokUi.disableThinking') : value })
  }
  if (!active.family) return buildThinkingOptions({ reasoning_efforts: active.efforts }, t)
  const ranks = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
  const values = ranks.filter((v) => variants.value.some((m) => m.variant === v))
  return buildThinkingOptions({ reasoning_efforts: values }, t).filter(
    (o) => o.value !== 'default' || variants.value.some((m) => !m.variant),
  )
})
const supportsPersistent = computed(() =>
  props.detail.driverId === 'codex' && selected.value?.efforts?.includes('persistent') === true,
)
const persistent = computed(() => supportsPersistent.value && props.detail.effort === 'persistent')
const previousLevels = new Map<string, string>()
const preferenceKey = computed(() => JSON.stringify([props.detail.id, selected.value?.id]))
const index = computed(() => {
  const effort = persistent.value ? previousLevels.get(preferenceKey.value) : props.detail.effort
  const position = levels.value.findIndex(o => o.value === (selected.value?.variant || effort || 'default'))
  return persistent.value && position < 0 ? 0 : position
})
function togglePersistent() {
  const model = selected.value
  if (!model || !supportsPersistent.value || !props.canConfigure) return
  if (persistent.value) {
    changeLevel(index.value)
    return
  }
  previousLevels.set(preferenceKey.value, levels.value[index.value]?.value ?? 'default')
  emit('model', model.id, 'persistent')
}
function changeLevel(i: number) {
  const level = levels.value[i]?.value
  const m = selected.value
  if (!m || !level || !props.canConfigure) return
  if (!m.family) emit('model', m.id, level === 'default' ? undefined : level)
  else {
    const variant = variants.value.find((v) => (v.variant || 'default') === level)
    if (variant) emit('model', variant.id)
  }
}
function changeModel(id: string) {
  const pick = choices.value.find((c) => c.value === id)
  if (pick && props.canConfigure && (!selected.value || family(selected.value) !== id)) emit('model', pick.id)
}
const accept = computed(() =>
  [
    '.txt',
    '.md',
    '.csv',
    '.json',
    ...(selected.value?.image ? ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] : []),
    ...(selected.value?.audio
      ? [
          'audio/mp4',
          'audio/ogg',
          'audio/webm',
          'audio/wav',
          'audio/mpeg',
          '.m4a',
          '.wav',
          '.mp3',
          '.ogg',
          '.webm',
        ]
      : []),
  ].join(','),
)
const parts = new Map<string, MediaContent | string>()
let disposed = false
const sending = ref(false)
const { voiceInputAvailable, loadVoiceAvailability } = useVoiceAvailability(readVoiceAvailability)
void loadVoiceAvailability()
const composer = ref<InstanceType<typeof ChatComposer>>()
const openReference = useDesktopReference()
const drafts = inject(externalDraftKey, null)
const sessionId = props.detail.id
const saved = drafts?.read(sessionId)
const references = ref<ChatReference[]>(saved?.references ?? [])
const restoring = ref(false)
const {
  pendingAtt,
  attUploading,
  recording,
  voicePending,
  recordSecs,
  recordLevels,
  startRecord: beginRecording,
  stopRecord,
  cancelRecord,
  onChatDrop,
  isChatDragging,
  onChatDragEnter,
  onChatDragOver,
  onChatDragLeave,
  onFilePicked,
  onPaste,
  removeAtt,
} = useChatAttachments({
  async onDropFiles(files) {
    if (disposed || sending.value) return
    try {
      if (files.length + references.value.length > 50) throw new Error()
      const dropped = await Promise.all(files.map(referenceDroppedFile))
      if (!disposed) for (const reference of dropped) composer.value?.insertReferenceChip(reference)
    } catch {
      showAppError(
        local(
          '无法引用，请拖入最多 50 个有效的本机文件或文件夹。',
          'Drop up to 50 valid local files or folders.',
          '有効なファイルまたはフォルダーを50件までドロップしてください。',
        ),
      )
    }
  },
  async uploadAttachment(file) {
    if (disposed) throw new Error()
    const part = await readPart(file)
    const meta = await uploadDesktopAgentAttachment(file)
    const size = pendingAtt.value.reduce((n, f) => n + (f.size || 0), 0) + meta.size
    if (disposed || size > 4 * 1024 * 1024 || pendingAtt.value.length >= 8) {
      await deleteDesktopDraftAttachment(meta.attach_id)
      throw new Error(local('最多 8 个附件，共 4 MiB。', 'Up to 8 files, 4 MiB total.', '最大8件、合計4 MiBまでです。'))
    }
    parts.set(meta.attach_id, part)
    return { attach_id: meta.attach_id, ext: meta.ext, name: file.name, size: meta.size }
  },
  async deleteDraftAttachment(id) {
    parts.delete(id)
    await deleteDesktopDraftAttachment(id)
  },
  onError: showAppError,
  async onRecording(file) {
    const original = props.draft
    voicePending.value = true
    let text
    try {
      text = await transcribeDesktopRecording(file)
      if (!text) throw new Error()
    } catch {
      if (!disposed) showAppError(local('录音转写失败，请检查咕咕的语音识别设置。', 'Transcription failed. Check Gugu speech settings.', '文字起こしに失敗しました。Gugu の音声認識設定を確認してください。'))
      return
    } finally {
      voicePending.value = false
    }
    if (disposed) return
    const unchanged = original === props.draft
    const merged = [props.draft, text].filter(Boolean).join('\n')
    emit('draft', merged)
    await nextTick()
    if (!voiceDraftOnly && unchanged && props.draft === merged) await submit()
  },
})

async function readPart(file: File): Promise<MediaContent | string> {
  const ext = file.name.split('.').pop()?.toLowerCase()
  const raw = file.type.split(';')[0].toLowerCase()
  // 系统选择器可能使用 audio/x-m4a、audio/x-wav，或没有给出 MIME。
  const audioTypes: Record<string, string> = {
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    webm: 'audio/webm',
  }
  const mimeType =
    !raw || raw === 'application/octet-stream' || raw.startsWith('audio/') || raw === 'video/mp4'
      ? (audioTypes[ext ?? ''] ?? raw)
      : raw
  const invalid = () =>
    new Error(
      local(
        '请检查文件格式和大小，最多 8 个，共 4 MiB，文本合计最多 64000 字符。',
        'Check format and size. Up to 8 files, 4 MiB and 64000 text characters.',
        '形式とサイズを確認してください。最大8件、合計4 MiB、テキスト64000文字まで。',
      ),
    )
  if (!file.size || file.size > 4 * 1024 * 1024) throw invalid()
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (disposed) throw new Error()
  if (mimeType && accept.value.split(',').includes(mimeType)) {
    let binary = ''
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return { type: mimeType.startsWith('image') ? 'image' : 'audio', mimeType, data: btoa(binary) }
  } else if (ext && ['txt', 'md', 'csv', 'json'].includes(ext) && bytes.length <= 256000 && !bytes.includes(0)) {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (content.length > 64000) throw invalid()
    return content
  } else throw invalid()
}

pendingAtt.value = saved?.attachments.map(file => ({ ...file })) ?? []
watch(pendingAtt, files => {
  if (!files.length && !drafts?.read(sessionId)?.attachments.length) return
  drafts?.patch(sessionId, { attachments: files.map(({ _thumbUrl, ...file }) => file) })
}, { flush: 'sync' })
watch(references, value => {
  if (!value.length && !drafts?.read(sessionId)?.references.length) return
  drafts?.patch(sessionId, { references: value })
}, { flush: 'sync' })

function releasePreviews() {
  for (const file of pendingAtt.value) if (file._thumbUrl) URL.revokeObjectURL(file._thumbUrl)
  parts.clear()
}
// 发送途中切走又返回时，由原会话的回执清理重新挂载的输入框。
watch(() => drafts?.read(sessionId), value => {
  if (value || (!pendingAtt.value.length && !references.value.length)) return
  releasePreviews()
  pendingAtt.value = []
  references.value = []
})

function unavailable() {
  showAppError(local('草稿附件不可用，请移除后重新添加。', 'Draft attachment unavailable. Remove and add it again.', '下書きの添付ファイルを削除して追加し直してください。'))
}

async function restoreAttachments() {
  restoring.value = true
  try {
    await Promise.all(pendingAtt.value.map(async file => {
      const id = file.attach_id!
      try {
        const { blob } = await downloadDesktopAgentAttachment(id)
        const part = await readPart(new File([blob], file.name!, { type: blob.type }))
        if (disposed || !pendingAtt.value.includes(file)) return
        parts.set(id, part)
        if (typeof part !== 'string' && part.type === 'image') file._thumbUrl = URL.createObjectURL(blob)
      } catch {
        if (!disposed && pendingAtt.value.includes(file)) unavailable()
      }
    }))
  } finally { restoring.value = false }
}
if (pendingAtt.value.length) void restoreAttachments()

// 录音或转写期间遇到运行中的任务，即使转写完成时已空闲，也不自动发送。
let voiceDraftOnly = false
function startRecord() {
  voiceDraftOnly = props.busy || !props.canSend
  return beginRecording()
}
watch(() => props.busy, busy => {
  if (busy) voiceDraftOnly = true
}, { flush: 'sync' })

function hasComposerDraft() {
  return Boolean(props.draft.trim() || pendingAtt.value.length || references.value.length || recording.value || voicePending.value)
}
async function restoreQueuedDraft(taken: { text: string; files: MediaContent[]; references: string[] }) {
  emit('draft', taken.text)
  const restored: ChatFile[] = []
  for (let i = 0; i < taken.files.length; i++) {
    const media = taken.files[i]!
    const ext = media.mimeType.split('/')[1]?.replace('jpeg', 'jpg').replace(/[^a-z0-9]+/giu, '') || (media.type === 'image' ? 'png' : 'mp3')
    const name = `${media.type}-${i + 1}.${ext}`
    const binary = atob(media.data)
    const bytes = new Uint8Array(binary.length)
    for (let j = 0; j < binary.length; j++) bytes[j] = binary.charCodeAt(j)
    const file = new File([bytes], name, { type: media.mimeType })
    const meta = await uploadDesktopAgentAttachment(file)
    parts.set(meta.attach_id, media)
    const _thumbUrl = media.type === 'image' ? `data:${media.mimeType};base64,${media.data}` : undefined
    restored.push({ ...meta, kind: media.type, _thumbUrl })
  }
  if (restored.length) {
    pendingAtt.value = [...pendingAtt.value, ...restored]
    if (drafts) drafts.patch(props.detail.id, { attachments: [...pendingAtt.value] })
  }
  void nextTick(() => composer.value?.focus?.())
}
function insertMessageQuote(text: string, author: ExternalSessionDetail['driverId'] | 'self') {
  composer.value?.insertMessageQuote(text, author === 'self', author === 'self' ? undefined : author)
}
defineExpose({ insertMessageQuote, restoreQueuedDraft, hasComposerDraft, onChatDrop, isChatDragging, onChatDragEnter, onChatDragOver, onChatDragLeave })
const hasFiles = computed(() => !!pendingAtt.value.length || !!references.value.length || attUploading.value || recording.value || voicePending.value)
watch(hasFiles, (value) => emit('files', value), { immediate: true })
const disabled = computed(
  () => !props.canSend || sending.value || restoring.value || attUploading.value || voicePending.value || recording.value || (!props.draft.trim() && !pendingAtt.value.length),
)
const picker = ref<InstanceType<typeof ChatModelPicker>>()
const commands = computed(() => {
  const items = [
    { command: '/reference', label: local('添加引用', 'Add reference', '参照を追加'), description: '@', insert: '@' },
    { command: '/attach', label: t('chat.addAttachment'), description: local('选择本机文件', 'Choose local files', 'ローカルファイルを選択'), insert: '' },
  ]
  for (const name of ['model', 'stop']) {
    if (name === 'model' ? !choices.value.length || !props.canConfigure || attUploading.value : !props.busy) continue
    items.push({ command: '/' + name, label: t('chat.commands.' + name + '.label'),
      description: t('chat.commands.' + name + '.description'), insert: '' })
  }
  for (const entry of props.detail.commands ?? []) {
    const command = '/' + entry.name
    if (['/model', '/stop', '/attach', '/reference'].includes(command)) continue
    items.push({ command, label: entry.description || entry.name, description: entry.hint || '', insert: command + ' ' })
  }
  return items
})

function runCommand(command: string) {
  if (command !== '/model' && command !== '/stop') return false
  if (!commands.value.some(item => item.command === command)) {
    showAppError(local('当前无法使用此命令', 'Command currently unavailable', '現在このコマンドは使用できません'))
    return true
  }
  if (command === '/model' && picker.value) {
    picker.value.show()
    return true
  }
  if (command === '/stop' && props.busy) {
    emit('cancel')
    return true
  }
  return false
}

async function submit(steer = false) {
  if (disabled.value || disposed) return
  const attachments = [...pendingAtt.value]
  const files: MediaContent[] = []
  let text = props.draft
  for (const f of attachments) {
    const part = parts.get(f.attach_id!)
    if (typeof part === 'string') text += '\n\n[' + f.name + ']\n' + part
    else if (part) files.push(part)
    else return unavailable()
  }
  sending.value = true
  try {
    const context = await turnReferences([...references.value]).catch(() => null)
    if (disposed) return
    if (!context) return showAppError(local('无法读取引用，请检查后重新添加。', 'Check and re-add unavailable references.', '参照を確認して追加し直してください。'))
    text += context.suffix
    if (text.length > 64000)
      return showAppError(
        local(
          '消息、引用和文本附件合计最多 64000 字符',
          'Message, references and text files exceed 64000 characters',
          '合計64000文字までです',
        ),
      )
    if (
      await props.send(
        files,
        text,
        context.files,
        ...(steer && props.detail.steerDelivery ? [true] : []),
      )
    ) {
      if (!drafts) {
        attachments.forEach(removeAtt)
        references.value = []
      }
    }
  } finally {
    sending.value = false
  }
}
function previewAttachment(file: ChatFile) {
  const part = file.attach_id ? parts.get(file.attach_id) : undefined
  const url = part && typeof part !== 'string' && part.type === 'image'
    ? `data:${part.mimeType};base64,${part.data}`
    : file._thumbUrl
  if (!url) return
  openPreviewLightbox({
    items: [{ key: file.attach_id || file.name, kind: 'image', label: file.name || local('图片预览', 'Image preview', '画像プレビュー'), url }],
    ariaLabel: local('图片预览', 'Image preview', '画像プレビュー'),
    closeLabel: label('关闭'),
  })
}
function onSelectionDraft(event: Event) {
  const { reference, ...selection } = (event as CustomEvent<SelectionDraft>).detail
  if (!reference || disposed) return
  if (references.value.length >= 50) return
  references.value = [...references.value, { ...reference, selection }]
  void nextTick(() => composer.value?.focus?.())
}
onMounted(() => window.addEventListener(selectionDraftEvent, onSelectionDraft))
onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener(selectionDraftEvent, onSelectionDraft)
  releasePreviews()
})
</script>

<template>
  <ChatComposer
    text-only
    :suggest-objects="suggestReferences"
    :command-options="commands"
    :run-command="runCommand"
    expanded
    :owner-z="0"
    :vw="0"
    ref="composer"
    v-model:references="references"
    :model-value="draft"
    @update:model-value="emit('draft', $event)"
    :pending-att="pendingAtt"
    :att-uploading="attUploading"
    :voice-pending="voicePending"
    :file-accept="accept"
    :on-file-picked="onFilePicked"
    :on-paste="onPaste"
    :on-remove-att="removeAtt"
    :on-open-file="previewAttachment"
    :on-reference-click="openReference"
    :recording="recording"
    :record-secs="recordSecs"
    :record-levels="recordLevels"
    :voice-input-available="voiceInputAvailable"
    :voice-input-title="busy ? local('转写到草稿，不自动发送', 'Transcribe to draft without sending', '下書きに文字起こしし、自動送信しません') : local('使用咕咕语音识别，转为文字后发送', 'Transcribe with Gugu and send as text', 'Gugu で音声を文字に変換して送信')"
    :on-start-record="startRecord"
    :on-stop-record="stopRecord"
    :on-cancel-record="cancelRecord"
    :approval-title="detail.approval === 'smart'
      ? local('智能授权由客户端按原生策略自动判断，部分操作仍可能询问。咕咕 MCP 单独审批。切换从下一轮生效。', 'Smart approval follows native client policy; some operations may still prompt you. Gugu MCP approvals are separate. Changes apply next turn.', 'スマート承認はクライアントのポリシーに従って自動判断します。一部の操作は確認が必要です。咕咕 MCP は別途承認します。変更は次のターンから有効です。')
      : detail.approval === 'full'
        ? local('完全授权按客户端策略自动放行，咕咕 MCP 可授权操作自动执行。切换从下一轮生效。', 'Full access approves eligible actions according to client policy and Gugu MCP rules. Changes apply next turn.', 'フルアクセスはクライアント設定と咕咕 MCP ルールに従い自動承認します。変更は次のターンから有効です。')
        : local('原生客户端请求审批时才会询问，部分命令可直接执行。咕咕 MCP 单独审批。切换从下一轮生效。', 'Only client approval requests prompt you. Some commands run directly. Gugu MCP approvals are separate. Changes apply next turn.', 'クライアントが承認を求めた場合のみ確認します。一部のコマンドは直接実行されます。咕咕 MCP は別途承認します。変更は次のターンから有効です。')"
    :approval-mode="detail.approval"
    :approval-modes="provider?.approvals"
    :automatic-mode-available="(provider?.approvals?.length ?? 0) > 1"
    :automatic-mode-enabled="detail.approval !== 'confirm'"
    :automatic-mode-saving="Boolean(savingPreference)"
    :on-toggle-automatic-mode="mode => emit('toggle', mode === 'auto' ? (detail.driverId === 'gugu' ? 'full' : normalizeApprovalMode(detail.driverId, 'auto')) : mode)"
    :streaming="busy"
    :send-disabled="disabled"
    :on-send="submit"
    :on-stop-streaming="() => emit('cancel')"
  >
    <template #models>
      <ChatModelPicker ref="picker" v-if="choices.length" :groups="modelGroups" :disabled="(!canConfigure && !savingPreference) || attUploading"
        :model-value="selected ? family(selected) : ''" @update:model-value="changeModel"
        :effort-key="selected ? family(selected) : ''" :efforts="levels" :effort-index="index"
        :persistent="supportsPersistent ? persistent : undefined" @toggle-persistent="togglePersistent"
        @update:effort-index="changeLevel" @reselect-effort="persistent && changeLevel($event)" />
    </template>
  </ChatComposer>
</template>
