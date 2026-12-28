<script setup lang="ts">
import { computed, ref } from 'vue'
import GuguChatQueue from '@/components/common/gugu-chat/queue/GuguChatQueue.vue'
import type { QueuedMessage } from '@/components/common/gugu-chat/queue/useChatQueue'
import type { ChatFile } from '@/components/common/gugu-chat/chatTypes'
import PreviewLightbox from '@/components/common/viewers/PreviewLightbox.vue'
import ImageViewer from '@/components/common/viewers/ImageViewer.vue'
import { useWorkspaceFileOpener } from '@/composables/mind/useMindRefActions'
import { errorMessage, showAppError } from '@/composables/core/useAppToast'
import type { PendingQueueChange } from '@gugu/core/agent-sessions'
import { createExternalClient } from '../client'
import type { ExternalSessionDetail, MediaContent, QueueChange, QueuedAttachmentMeta } from '../types'
import { label, local } from '../utils/locale'

const props = defineProps<{
  detail: ExternalSessionDetail
  change: (id: string, change: QueueChange) => Promise<boolean>
  hasDraft?: () => boolean
}>()
const emit = defineEmits<{
  'edit-to-composer': [taken: { text: string; files: MediaContent[]; references: string[] }]
}>()
const openWorkspaceFile = useWorkspaceFileOpener()
const saving = ref(false)
const previewImage = ref('')
const previewAudio = ref('')
const metaMap = new WeakMap<ChatFile, { key: number; version: number; meta: QueuedAttachmentMeta }>()

const entries = computed<QueuedMessage[]>(() => (props.detail.queue ?? []).map(item => {
  const metas: QueuedAttachmentMeta[] = item.attachmentItems?.length
    ? item.attachmentItems
    : Array.from({ length: item.attachments }, (_, i) => ({
        name: local(`附件 ${i + 1}`, `Attachment ${i + 1}`, `添付 ${i + 1}`),
        kind: 'file' as const,
      }))
  const attachments: ChatFile[] = metas.map(meta => {
    const file: ChatFile = {
      name: meta.name,
      kind: meta.kind,
      mime: meta.mimeType,
    }
    metaMap.set(file, { key: item.key, version: item.version, meta })
    return file
  })
  return {
    queueId: props.detail.id,
    queue_id: props.detail.id,
    sessionId: props.detail.sessionNumber ?? null,
    key: item.key,
    viewGeneration: item.version,
    attachments,
    references: [],
    text: item.text,
  }
}))

async function openAttachment(file: ChatFile) {
  const entry = metaMap.get(file)
  if (!entry) return
  const { key, version, meta } = entry
  try {
    if (meta.mediaIndex !== undefined && (meta.kind === 'image' || meta.kind === 'audio')) {
      const media = await createExternalClient().queueMedia(props.detail.id, key, version, meta.mediaIndex)
      if (!media) return
      const url = `data:${media.mimeType};base64,${media.data}`
      if (media.type === 'image') previewImage.value = url
      else previewAudio.value = url
      return
    }
    if (meta.reference) {
      await openWorkspaceFile(meta.reference, { revealUnsupportedFile: true })
    }
  } catch (error) {
    showAppError(errorMessage(error))
  }
}

async function change(change: QueueChange) {
  if (saving.value) return false
  saving.value = true
  try { return await props.change(props.detail.id, change) }
  finally { saving.value = false }
}
function move(id: string, action: PendingQueueChange) {
  if (id !== props.detail.id || action.kind !== 'move') return Promise.resolve(false)
  return change({ kind: 'move', key: action.key, target: action.target, expectedOrder: [...action.expectedOrder] })
}
async function act(key: number, kind: 'remove' | 'steer' | 'edit') {
  const row = props.detail.queue?.find(item => item.key === key)
  if (!row || saving.value) return
  const version = row.version
  if (kind === 'edit') {
    if (props.hasDraft?.()) {
      showAppError(local('请先发送或清空当前输入内容。', 'Send or clear your current draft first.', '現在の入力を送信またはクリアしてください。'))
      return
    }
    saving.value = true
    try {
      const taken = await createExternalClient().queueTake(props.detail.id, key, version)
      if (taken) emit('edit-to-composer', taken)
    } catch (error) {
      showAppError(errorMessage(error))
    } finally {
      saving.value = false
    }
  }
  else if (kind === 'remove') void change({ kind, key, version })
  else if (props.detail.steerDelivery) void change({ kind, key, version, delivery: props.detail.steerDelivery })
}
</script>

<template>
  <GuguChatQueue :pending-queue="entries" :messages="[]" :session-id="detail.sessionNumber ?? null"
    :streaming="!!detail.steerDelivery && !detail.queuePaused" expanded :editing="saving" editable
    :on-change-queued="move" :on-open-file="openAttachment" :steer-ready="() => true"
    @edit-queued="item => act(item.key, 'edit')" @remove-queued="(_, key) => act(key, 'remove')"
    @steer-queued="(_, key) => act(key, 'steer')" />
  <PreviewLightbox
    :show="Boolean(previewImage || previewAudio)"
    :aria-label="previewImage ? local('图片预览', 'Image preview', '画像プレビュー') : local('音频预览', 'Audio preview', '音声プレビュー')"
    :close-label="label('关闭')"
    @close="previewImage = ''; previewAudio = ''"
  >
    <ImageViewer v-if="previewImage" :blob-url="previewImage" />
    <audio v-else-if="previewAudio" class="queue-audio-preview" controls autoplay :src="previewAudio" />
  </PreviewLightbox>
</template>

<style scoped>
.queue-audio-preview { max-width: 100%; }
</style>
