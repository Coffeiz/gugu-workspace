import { createCanonicalRunner } from './harness/create-harness.js'
import type { CanonicalRunContext } from './models.js'
import type { CanonicalContextPorts, CanonicalRunPreparationPorts, AgentRunnerPorts } from './ports.js'
import type { HarnessExecutorPorts } from '@gugu/sandbox/contracts'
import { connectProviderHarness, connectProviderHarnessWithContextFactory } from './providers/runtime.js'
import type { ProviderRuntimeOptions, ProviderContextFactoryInput } from './providers/runtime.js'
import type { AgentObservationPort } from './observation.js'

/**
 * 同一可信模型绑定下供 Host 摘要、反思等后台分支复用的 Provider 能力。
 * 不包含密钥读取或模型选择；每个调用仍须传入原 Run 的模型身份。
 */
export type AgentProviderAuxiliaryPorts = Pick<ReturnType<typeof connectProviderHarness>['provider'],
  'branchProvider' | 'reflectionProvider' | 'summaryProjection' | 'completeText'>

/** Agent Harness 的可移植组合入口；可信身份、存储、授权和执行能力由 Host 注入。 */
export interface AgentRuntimeOptions {
  /** Host 注入的通用非阻塞诊断观测端口。 */
  observation?: AgentObservationPort
  context: CanonicalContextPorts
  runPreparation?: CanonicalRunPreparationPorts
  executor: HarnessExecutorPorts
  runtime: Omit<AgentRunnerPorts<CanonicalRunContext>, 'context' | 'execution' | 'reply' | 'provider'>
  provider: Omit<ProviderRuntimeOptions, 'references' | 'prepareRequest' | 'digest' | 'nextId'>
}

/** 同一组上下文端口同时供 Provider 与 Harness 使用，避免模型身份或历史分叉。 */
export function createAgentRuntime(options: AgentRuntimeOptions) {
  const observation = options.observation ?? options.runtime.observation ?? options.provider.observation
  const connected = connectProviderHarness(options.context, { ...options.provider, observation })
  const harness = createCanonicalRunner({
    context: connected.context,
    runPreparation: options.runPreparation,
    executor: options.executor,
    runtime: { ...options.runtime, observation, provider: connected.provider },
  })
  return { harness, provider: connected.provider, close: () => connected.provider.close() }
}

export interface AgentRuntimeContextFactoryOptions extends Omit<AgentRuntimeOptions, 'context'> {
  context: ProviderContextFactoryInput
}

/** 共享实际Provider实例的异步资源装配；旧同步入口保持原调用契约。 */
export async function createAgentRuntimeWithContextFactory(options: AgentRuntimeContextFactoryOptions) {
  const observation = options.observation ?? options.runtime.observation ?? options.provider.observation
  const connected = await connectProviderHarnessWithContextFactory(options.context, {
    ...options.provider, observation,
  })
  try {
    const harness = createCanonicalRunner({ context: connected.context, runPreparation: options.runPreparation,
      executor: options.executor, runtime: { ...options.runtime, observation, provider: connected.provider } })
    return { harness, close: () => connected.provider.close() }
  } catch (error) { await connected.provider.close(); throw error }
}
