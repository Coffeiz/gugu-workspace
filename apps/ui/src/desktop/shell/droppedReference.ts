import type { DesktopBridge } from '@gugu/core/desktop'
import { DesktopBridgeError } from '@desktop/bridge/bridge'
import { errorMessage, showAppError, showAppNotice } from '@/composables/core/useAppToast'
import { useMindRefActions } from '@/composables/mind/useMindRefActions'
import { i18n } from '@/i18n'
import type { ChatReference } from '@/components/common/gugu-chat/chatTypes'

export function fileBridge() {
  return (window as Window & { guguDesktop?: DesktopBridge }).guguDesktop
}

export async function referenceDroppedFile(file: File) {
  const bridge = fileBridge()
  if (!bridge?.createDroppedFileReference) throw new DesktopBridgeError('unsupported', '请在桌面应用中拖入本机文件')
  const result = await bridge.createDroppedFileReference(file, true)
  if (result.ok === false) throw new DesktopBridgeError(result.error.code, result.error.message)
  return result.result
}

export function useDesktopReference() {
  const { openMindRef } = useMindRefActions()
  return async (reference: ChatReference, resolveHistory?: () => Promise<string | null>) => {
    try {
      const { type, id } = reference
      const file = type === 'folder' || type === 'file'
      const target = ((file && String(id).startsWith('history-')) || (type === 'event' && String(id).startsWith('snapshot-'))) ? await resolveHistory?.() : id
      if (!target || (!file && !Number.isSafeInteger(Number(target))))
        return showAppNotice(i18n.global.t('mindUi.referenceMissing'))
      // 拖入目录和文件使用相同的桌面凭据，文件库目录则走应用内定位。
      const kind = file && String(target).startsWith('drop-') ? 'file' : type
      if (!await openMindRef(kind, target, { revealUnsupportedFile: true }) && file)
        showAppNotice(i18n.global.t('mindUi.referenceMissing'))
    } catch (error) { showAppError(errorMessage(error)) }
  }
}
