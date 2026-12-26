import type { ProjectBusinessPort } from '@gugu/business-contracts'
import { AgentToolRegistry, createProjectSliceTools } from './tools/index.js'

export interface AgentRuntimeConfig {
  projects: ProjectBusinessPort
}

export interface AgentRuntime {
  readonly tools: AgentToolRegistry
}

/** 独立内置 Agent 运行时工厂：只依赖业务契约端口，不加载宿主或数据库实现。 */
export function createAgentRuntime(config: AgentRuntimeConfig): AgentRuntime {
  const tools = new AgentToolRegistry()
  tools.registerMany(createProjectSliceTools(config.projects))
  return { tools }
}

export { AgentToolRegistry, createProjectSliceTools, type AgentSliceTool } from './tools/index.js'
