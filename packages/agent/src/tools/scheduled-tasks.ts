import {
  CreateScheduledTaskInputSchema,
  ListScheduledTasksInputSchema,
  SCHEDULED_TASK_CREATE_METHOD,
  SCHEDULED_TASK_LIST_METHOD,
  type ScheduledTaskBusinessPort,
} from '@gugu/business-contracts'
import type { AgentSliceTool } from './index.js'

/** 定时任务读写垂直切片工具：仅依赖 @gugu/business-contracts。 */
export function createScheduledTaskSliceTools(port: ScheduledTaskBusinessPort): readonly AgentSliceTool[] {
  const listTasksTool: AgentSliceTool = {
    name: 'list_scheduled_tasks',
    method: SCHEDULED_TASK_LIST_METHOD,
    description: '列出当前账号的定时任务。',
    effect: 'read',
    parseInput(rawInput) {
      return ListScheduledTasksInputSchema.parse(rawInput ?? {})
    },
    async execute(context, rawInput, options) {
      const parsed = ListScheduledTasksInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询定时任务参数无效', retryable: false } }
      }
      return port.listTasks(context, parsed.data, { signal: options.signal })
    },
  }

  const createTaskTool: AgentSliceTool = {
    name: 'create_scheduled_task',
    method: SCHEDULED_TASK_CREATE_METHOD,
    description: '创建定时任务，要求稳定 operationId 实现幂等去重。',
    effect: 'write',
    parseInput(rawInput) {
      return CreateScheduledTaskInputSchema.parse(rawInput)
    },
    async execute(context, rawInput, options) {
      const parsed = CreateScheduledTaskInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '创建定时任务参数无效', retryable: false } }
      }
      if (!options.operationId.trim()) {
        return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      }
      return port.createTask(context, parsed.data, { operationId: options.operationId, signal: options.signal })
    },
  }

  return [listTasksTool, createTaskTool]
}
