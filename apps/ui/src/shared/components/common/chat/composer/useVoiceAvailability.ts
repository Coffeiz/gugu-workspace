import { onMounted, onUnmounted, ref } from 'vue'
import { subscribeModelConfigChanged } from '@/services/modelConfigEvents'

export function useVoiceAvailability(read: () => Promise<{ available: boolean }>) {
  const voiceInputAvailable = ref(false)
  let voiceAvailabilityRequest = 0
  async function loadVoiceAvailability() {
    const request = ++voiceAvailabilityRequest
    try {
      const result = await read()
      if (request === voiceAvailabilityRequest) voiceInputAvailable.value = result?.available === true
    } catch {
      if (request === voiceAvailabilityRequest) voiceInputAvailable.value = false
    }
  }

  let unsubscribe: (() => void) | undefined
  onMounted(() => {
    window.addEventListener('gugu-model-settings-changed', loadVoiceAvailability)
    unsubscribe = subscribeModelConfigChanged(loadVoiceAvailability)
  })
  onUnmounted(() => {
    voiceAvailabilityRequest++
    window.removeEventListener('gugu-model-settings-changed', loadVoiceAvailability)
    unsubscribe?.()
  })
  return { voiceInputAvailable, loadVoiceAvailability }
}
