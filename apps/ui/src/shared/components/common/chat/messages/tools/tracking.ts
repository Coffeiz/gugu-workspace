import { inject, ref, watch, type InjectionKey } from 'vue'
import { agentApi } from '@/services/api'
import type { TrackingResult } from '@gugu/core/agent-sessions'

export const trackingRequest: InjectionKey<typeof agentApi.tracking> = Symbol('sessionTracking')
export function useTracking(session: () => number | null, delivery: () => string | undefined) {
  const request = inject(trackingRequest,agentApi.tracking)
  const tracking = ref<TrackingResult>()
  const stopping = ref(false)
  const trackingError = ref(false)
  let revision = 0
  let pending = false
  async function refresh(action: 'status' | 'stop') {
    const id = session(), delivery_id = delivery()
    if (!id || !delivery_id || stopping.value || (pending && action === 'status')) return
    pending = true
    const current = ++revision
    stopping.value = action === 'stop'
    try {
      const result = await request(id,{action,delivery_id})
      if (current === revision) {
        tracking.value = result
        trackingError.value = false
      }
    } catch {
      if (current === revision) trackingError.value = true
    } finally {
      if (current === revision) { stopping.value = false; pending = false }
    }
  }
  watch([session,delivery], ([id,key],_,cleanup) => {
    tracking.value = undefined
    trackingError.value = false
    stopping.value = false
    if (!id || !key) return
    void refresh('status')
    const timer = setInterval(() => {
      if (!document.hidden && !stopping.value && tracking.value?.tracking !== false) void refresh('status')
    },10000)
    cleanup(() => { revision++; pending = false; clearInterval(timer) })
  },{immediate:true})
  return { tracking, stopping, trackingError, stopTracking: () => refresh('stop') }
}
