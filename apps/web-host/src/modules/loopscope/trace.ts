import { createLoopScopeWorker } from '@gugu/agent-host/observation/loopscope'
import type { AgentObservationPort } from '@gugu/agent/observation'
import type { ProviderTransport } from '@gugu/model-gateway/providers'

export interface WebLoopScopeTrace {
  observation: AgentObservationPort
  forSource(source: 'web' | 'im' | 'scheduled' | 'reflection'): AgentObservationPort
  close(): Promise<void>
}

/** 仅在可信服务端配置明确开启时创建写入采集器。 */
export function createWebLoopScopeTrace(options: {
  enabled?: string
  endpoint?: string
  transport: ProviderTransport
}): WebLoopScopeTrace | undefined {
  const worker = createLoopScopeWorker(options)
  if (worker) return { observation: worker.forSource('web'), forSource: worker.forSource, close: worker.close }
}
