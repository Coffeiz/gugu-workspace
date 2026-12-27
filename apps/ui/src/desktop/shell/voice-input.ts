import { supportsConfiguredVoiceModel } from '@gugu/agent/config/voice-availability'
import { requestDesktopAuxiliaryModel } from '../account/agent-model-transport'
import { deleteDesktopDraftAttachment, hasDesktopAgentAttachmentBridge, uploadDesktopAgentAttachment } from './agent-attachment-transport'
import { encodeVoiceRecording } from './voice-recording'

export async function readVoiceAvailability() {
  if (!hasDesktopAgentAttachmentBridge()) return { available: false }
  const result = await requestDesktopAuxiliaryModel({ action: 'list' })
  if (result && 'items' in result && typeof result.voiceAvailable === 'boolean') return { available: result.voiceAvailable }
  return {
    available: !!result && 'items' in result && result.items.some(
      model => model.capability === 'speech_to_text' && model.enabled && supportsConfiguredVoiceModel(model),
    ),
  }
}

// 外部会话仅使用转写文本，不将录音作为外部模型的附件。
export async function transcribeDesktopRecording(file: File) {
  const recording = await uploadDesktopAgentAttachment(await encodeVoiceRecording(file), true)
  await deleteDesktopDraftAttachment(recording.attach_id)
  return recording.transcript?.trim()
}
