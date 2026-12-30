<template>
  <template v-if="coverAlt">
    <img v-if="thumbnail && !failed" :src="thumbnail" :alt="coverAlt" loading="lazy" @error="failed=true"/>
    <small v-else>{{ coverAlt }} · {{ t('smartView.unavailable') }}</small>
  </template>
  <FileCardSurface v-else :name="attachmentName(file)" :file-path="file.referenceId ?? file.file_path" :folder="folder" :folder-count="file.folderCount"
    :thumbnail="thumbnail" :extension="file.ext" :size="file.size_bytes ?? file.size" interactive :can-download="canDownload"
    @open="open" @download="download" />
</template>

<script setup lang="ts">
import { computed, shallowRef, watch, type PropType } from 'vue'
import { useI18n } from 'vue-i18n'
import FileCardSurface from './FileCardSurface.vue'
import { errorMessage, showAppError, showAppNotice } from '@/composables/core/useAppToast'
import { useMindRefActions } from '@/composables/mind/useMindRefActions'
import { useFileOpenAccess } from '@/services/fileOpenAccess'
import { usePathFileAccess } from '@/services/pathFileAccess'
import type { ChatFile } from '../../chatTypes'
import { attachmentName, IMG_EXTS } from '../messageDisplay'
import { useChatFileTargets } from '../useChatFileTargets'

const props = defineProps({ coverAlt:String, file: { type: Object as PropType<ChatFile>, required: true } })
const emit = defineEmits<{ open: [file: ChatFile]; download: [file: ChatFile] }>()
const { t } = useI18n()
const files = usePathFileAccess()
const desktop = useFileOpenAccess()
const { resolveAttachmentTarget, openLocalPath, decodeFile } = useChatFileTargets()
const { openMindRef } = useMindRefActions()
const path = computed(() => props.file.kind === 'sent_path' ? props.file.file_path : undefined)
const resolved = shallowRef<Awaited<ReturnType<typeof resolveAttachmentTarget>>>()
let pending: ReturnType<typeof resolveAttachmentTarget> | undefined
watch(path, (value, _, cleanup) => {
  resolved.value = undefined
  pending = undefined
  if (!value) return
  let active = true
  cleanup(() => { active = false })
  pending = resolveAttachmentTarget(value)
  void pending.then(target => { if (active) resolved.value = target }, () => {
    // 用户点击时由同一请求报告错误，不能把失败当作已授权。
  })
}, { immediate: true })

const folder = computed(() => props.file.kind === 'library_folder' || resolved.value?.kind === 'folder')
const libraryFile = computed(() => folder.value ? null : decodeFile(props.file.referenceId ?? resolved.value?.id))
const thumbnail = computed(() => {
  if (folder.value) return
  const file = props.file
  if (file._thumbUrl) return file._thumbUrl
  const extension = file.ext || /\.([a-z0-9]+)$/i.exec(file.name ?? '')?.[1]
  if (!extension || !IMG_EXTS.has(extension.toLowerCase())) return
  // 只使用宿主授权的引用，不从模型提供的文件名或路径直接加载图片。
  if (libraryFile.value) return files.thumbnailUrl(libraryFile.value)
  if (file.referenceId?.startsWith('drop-')) return files.systemReferenceUrl?.(file.referenceId, true)
})
const failed = shallowRef(false)
watch(thumbnail, () => { failed.value = false })
const canDownload = computed(() => props.file.referenceId || path.value ? !desktop && !!libraryFile.value : true)

async function open() {
  const file = props.file
  const original = path.value
  if (!file.referenceId && !original) return emit('open', file)
  try {
    const id = file.referenceId ?? (await pending)?.id
    if (file !== props.file || original !== path.value) return
    if (id && await openMindRef(folder.value ? 'folder' : 'file', id, { revealUnsupportedFile: true })) return
    if (!id && original && await openLocalPath(original)) return
    showAppNotice(t('mindUi.referenceMissing'))
  } catch (error) { showAppError(errorMessage(error)) }
}

async function download() {
  if (!props.file.referenceId && !path.value) return emit('download', props.file)
  try {
    if (libraryFile.value && canDownload.value) await files.download(libraryFile.value)
  } catch (error) { showAppError(errorMessage(error)) }
}
</script>
