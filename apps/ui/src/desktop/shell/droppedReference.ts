import type { DesktopBridge } from '@gugu/core/desktop'
import { DesktopBridgeError, desktopData } from '@desktop/bridge/bridge'
import { errorMessage, showAppError } from '@/composables/core/useAppToast'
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

export function openDrop(reference: ChatReference) {
  if (typeof reference.id === 'string' && reference.id.startsWith('drop-'))
    void desktopData.openDroppedFileReference(reference.id).catch(error => showAppError(errorMessage(error)))
}
