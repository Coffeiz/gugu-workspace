import { computed, ref, watchEffect } from 'vue'

export interface PersistentTiming {
  until?: number | null
  startedAt?: number
}

function clock(...parts: number[]) {
  return parts.map(part => String(part).padStart(2, '0')).join(':')
}

export function usePersistentTimer(timing: PersistentTiming) {
  const now = ref(Date.now())
  const source = computed(() => {
    if (timing.until != null && Number.isFinite(timing.until))
      return { kind: 'remaining', at: timing.until } as const
    if (timing.startedAt != null && Number.isFinite(timing.startedAt))
      return { kind: 'elapsed', at: timing.startedAt } as const
    return null
  })

  watchEffect(cleanup => {
    const target = source.value
    if (!target) return
    let timer: ReturnType<typeof setTimeout> | undefined
    // 按绝对时间对齐下次数字变化。后台休眠后重新校准，不累加 tick。
    function tick() {
      clearTimeout(timer)
      now.value = Date.now()
      if (!target || document.hidden) return
      const delta = target.at - now.value
      if (target.kind === 'remaining' && delta <= 0) return
      const unit = target.kind === 'remaining' ? 60_000 : 1000
      timer = setTimeout(tick, ((delta % unit) + unit) % unit || unit)
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    cleanup(() => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', tick)
    })
  })

  return computed(() => {
    const target = source.value
    if (!target) return { kind: 'starting', time: '--:--' } as const
    if (target.kind === 'remaining') {
      const minutes = Math.max(0, Math.ceil((target.at - now.value) / 60_000))
      return { kind: minutes ? 'remaining' : 'expired', time: clock(Math.floor(minutes / 60), minutes % 60) } as const
    }
    const seconds = Math.max(0, Math.floor((now.value - target.at) / 1000))
    return { kind: 'elapsed', time: clock(Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60) } as const
  })
}
