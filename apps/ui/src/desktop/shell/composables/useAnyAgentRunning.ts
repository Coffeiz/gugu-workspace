import { isExternalRunActive } from '@gugu/external-agents/contracts'
import { computed, onScopeDispose, ref } from 'vue'
import { sidebarPhase, useSessionListRefresh } from '@/components/common/gugu-chat/sessions/sessionLifecycle'
import { createExternalClient } from '../../external-agents/client'
import { listDesktopChatSessions } from '../agent-chat'
import { subscribeDesktopAgentRunChanges } from '../agent-session-transport'

/**
 * 复用现有咕咕与外部智能体运行态订阅，统一判断是否有任意会话处于进行中。
 * 任一会话开始运行即启动动画，全部结束/停止后自动停止。
 */
export function useAnyAgentRunning() {
  const guguRunning = ref(false)
  const externalRunning = ref(false)
  let disposed = false

  const refreshGugu = useSessionListRefresh(async () => {
    try {
      const rows = await listDesktopChatSessions()
      if (disposed) return
      guguRunning.value = rows.some((session) => {
        const phase = sidebarPhase(session)
        return phase === 'running' || phase === 'queued' || phase === 'stopping'
      })
    } catch { /* 侧栏状态指示器静默降级，不打断用户操作。 */ }
  })

  const service = createExternalClient()
  let externalTimer: ReturnType<typeof setTimeout> | undefined
  async function refreshExternal() {
    try {
      const rows = await service.list()
      if (disposed) return
      externalRunning.value = rows.some((session) => isExternalRunActive(session.state))
    } catch { /* 侧栏状态指示器静默降级，不打断用户操作。 */ }
  }
  function scheduleExternal() {
    if (disposed || externalTimer) return
    externalTimer = setTimeout(() => {
      externalTimer = undefined
      void refreshExternal()
    }, 80)
  }

  const unsubscribeGugu = subscribeDesktopAgentRunChanges(refreshGugu)
  const unsubscribeExternal = service.subscribe?.((id) => {
    if (id.startsWith('usage:') || id.startsWith('connection:')) return
    scheduleExternal()
  })

  const onForeground = () => {
    if (document.hidden) return
    refreshGugu()
    scheduleExternal()
  }
  window.addEventListener('focus', onForeground)
  document.addEventListener('visibilitychange', onForeground)

  refreshGugu()
  void refreshExternal()

  onScopeDispose(() => {
    disposed = true
    clearTimeout(externalTimer)
    unsubscribeGugu()
    unsubscribeExternal?.()
    window.removeEventListener('focus', onForeground)
    document.removeEventListener('visibilitychange', onForeground)
  })

  return computed(() => guguRunning.value || externalRunning.value)
}
