import type {
  CalendarBusinessPort,
  CanvasBusinessPort,
  ClientBusinessPort,
  NoteBusinessPort,
  ProjectBusinessPort,
  ScheduledTaskBusinessPort,
} from '@gugu/business-contracts'
import {
  AgentToolRegistry,
  createCalendarSliceTools,
  createCanvasSliceTools,
  createClientSliceTools,
  createNoteSliceTools,
  createProjectSliceTools,
  createScheduledTaskSliceTools,
} from './tools/index.js'

export interface AgentRuntimeConfig {
  projects: ProjectBusinessPort
  clients?: ClientBusinessPort
  calendar?: CalendarBusinessPort
  notes?: NoteBusinessPort
  canvas?: CanvasBusinessPort
  scheduledTasks?: ScheduledTaskBusinessPort
}

export interface AgentRuntime {
  readonly tools: AgentToolRegistry
}

/** 独立内置 Agent 运行时工厂：只依赖业务契约端口，不加载宿主或数据库实现。 */
export function createAgentRuntime(config: AgentRuntimeConfig): AgentRuntime {
  const tools = new AgentToolRegistry()
  tools.registerMany(createProjectSliceTools(config.projects))
  if (config.clients) tools.registerMany(createClientSliceTools(config.clients))
  if (config.calendar) tools.registerMany(createCalendarSliceTools(config.calendar))
  if (config.notes) tools.registerMany(createNoteSliceTools(config.notes))
  if (config.canvas) tools.registerMany(createCanvasSliceTools(config.canvas))
  if (config.scheduledTasks) tools.registerMany(createScheduledTaskSliceTools(config.scheduledTasks))
  return { tools }
}

export {
  AgentToolRegistry,
  createCalendarSliceTools,
  createCanvasSliceTools,
  createClientSliceTools,
  createNoteSliceTools,
  createProjectSliceTools,
  createScheduledTaskSliceTools,
  type AgentSliceTool,
} from './tools/index.js'
