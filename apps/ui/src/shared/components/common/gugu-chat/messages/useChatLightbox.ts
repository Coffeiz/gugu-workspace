import { useI18n } from 'vue-i18n'
import { pathFilesApi } from '@/services/api'
import { usePathFileAccess } from '@/services/pathFileAccess'
import { decodeMindFileReference } from '@/composables/mind/fileReference'
import { useOpenContainingFolder } from '@/composables/files/useOpenContainingFolder'
import { errorMessage, showAppError } from '@/composables/core/useAppToast'
import { closePreviewLightbox, openPreviewLightbox } from '@/composables/shared/usePreviewLightbox'
import { API_BASE } from '../chatConstants'
import type { ChatFile } from '../chatTypes'
import { useChatFileTargets } from './useChatFileTargets'

type ChatLightboxFile = ChatFile & { reference?: string }

export function useChatLightbox(readAttachment?: (id: string) => Promise<Blob>) {
  const { t } = useI18n()
  const { resolveAttachmentTarget, decodeFile } = useChatFileTargets()
  const openContainingFolder = useOpenContainingFolder()
  const pathFiles = usePathFileAccess()

  async function resolveChatImageUrl(file: ChatLightboxFile): Promise<string | null> {
    if (file._thumbUrl) return file._thumbUrl
    if (file.reference) {
      const decoded = decodeMindFileReference(file.reference)
      const url = decoded ? pathFiles.contentUrl(decoded) : pathFiles.systemReferenceUrl?.(file.reference)
      if (url) return url
    }
    if (file.attach_id && readAttachment) {
      try {
        const blob = await readAttachment(file.attach_id)
        return URL.createObjectURL(blob)
      } catch { /* fall through */ }
    }
    if (file.file_path) {
      return (pathFiles.sandboxContentUrl ? pathFiles.sandboxContentUrl(file.file_path) : pathFilesApi.sandboxContentUrl(file.file_path)) ?? null
    }
    if (file.attach_id) {
      return `${API_BASE}/agent/attachment/${file.attach_id}/download`
    }
    return null
  }

  async function revealChatImage(file: ChatLightboxFile) {
    if (file.reference) {
      const decoded = decodeMindFileReference(file.reference)
      if (decoded) {
        closePreviewLightbox()
        await openContainingFolder(decoded)
        return
      }
    }
    const path = file.file_path
    if (!path) return
    try {
      const target = await resolveAttachmentTarget(path)
      const decoded = target?.kind === 'file' ? decodeFile(target.id) : null
      if (decoded) {
        closePreviewLightbox()
        await openContainingFolder(decoded)
      } else {
        showAppError(t('mindUi.referenceMissing'))
      }
    } catch (error) {
      showAppError(errorMessage(error))
    }
  }

  function openImageLightbox(file: ChatFile, siblings: ChatFile[]) {
    const keyOf = (item: ChatLightboxFile) => item.attach_id || item.file_path || item.reference || item.name
    const targetKey = keyOf(file as ChatLightboxFile)
    const idx = Math.max(0, siblings.findIndex(item => keyOf(item as ChatLightboxFile) === targetKey))
    openPreviewLightbox({
      items: siblings.map(raw => {
        const item = raw as ChatLightboxFile
        return {
          key: keyOf(item),
          kind: 'image' as const,
          label: item.name || t('chat.viewImage'),
          resolveUrl: () => resolveChatImageUrl(item),
          canReveal: Boolean(item.file_path || (item.reference && decodeMindFileReference(item.reference))),
          onReveal: () => revealChatImage(item),
        }
      }),
      index: idx,
      ariaLabel: file.name || t('chat.viewImage'),
      closeLabel: t('common.actions.close'),
      revealLabel: t('filesUi.revealPreviewFolder'),
    })
  }

  function openComposerImageLightbox(file: ChatFile) {
    if (!file._thumbUrl) return false
    openPreviewLightbox({
      items: [{ key: file.name, kind: 'image', label: file.name, url: file._thumbUrl }],
      ariaLabel: file.name || t('chat.viewImage'),
      closeLabel: t('common.actions.close'),
    })
    return true
  }

  return { openImageLightbox, openComposerImageLightbox }
}
