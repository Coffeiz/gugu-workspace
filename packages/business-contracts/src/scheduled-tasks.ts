import { z } from 'zod'
import { BUSINESS_PROTOCOL_VERSION, type BusinessExecutionContext } from './auth.js'
import type { BusinessCallResult } from './projects.js'

export const SCHEDULED_TASK_LIST_METHOD = 'scheduled_tasks.list' as const
export const SCHEDULED_TASK_CREATE_METHOD = 'scheduled_tasks.create' as const

export const ScheduledTaskSummarySchema = z.strictObject({
  id: z.number().int().positive().safe(),
  name: z.string().min(1).max(100),
  cron: z.string().max(60),
  scheduleKind: z.enum(['cron', 'interval', 'once']).catch('cron'),
  channels: z.string().max(40),
  enabled: z.boolean(),
  executionMode: z.enum(['reminder', 'instruction']),
})
export type ScheduledTaskSummary = z.infer<typeof ScheduledTaskSummarySchema>

export const ListScheduledTasksInputSchema = z.strictObject({
  enabledOnly: z.boolean().default(false),
})
export type ListScheduledTasksInput = z.infer<typeof ListScheduledTasksInputSchema>

export const ListScheduledTasksOutputSchema = z.strictObject({
  tasks: z.array(ScheduledTaskSummarySchema),
})
export type ListScheduledTasksOutput = z.infer<typeof ListScheduledTasksOutputSchema>

export const CreateScheduledTaskInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  payload: z.string().trim().min(1).max(4000),
  cron: z.string().trim().min(1).max(60),
  channels: z.string().trim().min(1).max(40).default('app'),
  executionMode: z.enum(['reminder', 'instruction']).default('reminder'),
})
export type CreateScheduledTaskInput = z.infer<typeof CreateScheduledTaskInputSchema>

export const CreateScheduledTaskOutputSchema = z.strictObject({
  taskId: z.number().int().positive().safe(),
  name: z.string().min(1).max(100),
  enabled: z.boolean(),
})
export type CreateScheduledTaskOutput = z.infer<typeof CreateScheduledTaskOutputSchema>

export interface ScheduledTaskBusinessPort {
  listTasks(
    context: BusinessExecutionContext,
    input: ListScheduledTasksInput,
    options?: { signal?: AbortSignal },
  ): Promise<BusinessCallResult<ListScheduledTasksOutput>>
  createTask(
    context: BusinessExecutionContext,
    input: CreateScheduledTaskInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<CreateScheduledTaskOutput>>
}

export const SCHEDULED_TASK_SLICE_METHODS = {
  protocolVersion: BUSINESS_PROTOCOL_VERSION,
  list: SCHEDULED_TASK_LIST_METHOD,
  create: SCHEDULED_TASK_CREATE_METHOD,
} as const
