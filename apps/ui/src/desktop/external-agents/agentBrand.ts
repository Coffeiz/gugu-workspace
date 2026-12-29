import { nativeDrivers, nativeProviders } from '@gugu/external-agents/contracts'
import AgentDriverIcon from './components/AgentDriverIcon.vue'

// 会话消息中可能是驱动编号，也可能是投递时保存的平台展示名。
export function desktopAgentBrand(source: string) {
  const key = source.trim().toLowerCase()
  const driverId = nativeDrivers.find(id => id === key || nativeProviders[id].name.toLowerCase() === key)
  if (driverId) return { driverId, name: nativeProviders[driverId].name, icon: AgentDriverIcon }
}
