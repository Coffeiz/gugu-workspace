import {
  CALENDAR_CREATE_EVENT_METHOD,
  CALENDAR_DELETE_EVENT_METHOD,
  CALENDAR_LIST_EVENTS_METHOD,
  CALENDAR_UPDATE_EVENT_METHOD,
  CreateCalendarEventInputSchema,
  DeleteCalendarEventInputSchema,
  ListCalendarEventsInputSchema,
  UpdateCalendarEventInputSchema,
  type CalendarBusinessPort,
} from '@gugu/business-contracts'
import type { AgentSliceTool } from './index.js'

/** 日历读写垂直切片工具：仅依赖 @gugu/business-contracts。 */
export function createCalendarSliceTools(port: CalendarBusinessPort): readonly AgentSliceTool[] {
  const listEventsTool: AgentSliceTool = {
    name: 'list_events',
    method: CALENDAR_LIST_EVENTS_METHOD,
    description: '查询当前账号的日程活动与截止日期。',
    effect: 'read',
    parseInput(rawInput) {
      return ListCalendarEventsInputSchema.parse(rawInput ?? {})
    },
    async execute(context, rawInput, options) {
      const parsed = ListCalendarEventsInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询日程参数无效', retryable: false } }
      }
      return port.listEvents(context, parsed.data, { signal: options.signal })
    },
  }

  const createEventTool: AgentSliceTool = {
    name: 'create_event',
    method: CALENDAR_CREATE_EVENT_METHOD,
    description: '创建日程活动或截止日期，要求稳定 operationId 实现幂等去重。',
    effect: 'write',
    parseInput(rawInput) {
      return CreateCalendarEventInputSchema.parse(rawInput)
    },
    async execute(context, rawInput, options) {
      const parsed = CreateCalendarEventInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '创建日程参数无效', retryable: false } }
      }
      if (!options.operationId.trim()) {
        return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      }
      return port.createEvent(context, parsed.data, { operationId: options.operationId, signal: options.signal })
    },
  }

  const tools: AgentSliceTool[] = [listEventsTool, createEventTool]

  if (port.updateEvent) {
    const updateEvent = port.updateEvent.bind(port)
    tools.push({
      name: 'update_event',
      method: CALENDAR_UPDATE_EVENT_METHOD,
      description: '更新指定日程活动，支持 expectedVersion 乐观并发控制。',
      effect: 'write',
      parseInput: rawInput => UpdateCalendarEventInputSchema.parse(rawInput),
      async execute(context, rawInput, options) {
        const parsed = UpdateCalendarEventInputSchema.safeParse(rawInput)
        if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '更新日程参数无效', retryable: false } }
        if (!options.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
        return updateEvent(context, parsed.data, { operationId: options.operationId, signal: options.signal })
      },
    })
  }

  if (port.deleteEvent) {
    const deleteEvent = port.deleteEvent.bind(port)
    tools.push({
      name: 'delete_event',
      method: CALENDAR_DELETE_EVENT_METHOD,
      description: '软删指定日程活动；必须提供已批准的 confirmationReceiptId。',
      effect: 'write',
      destructive: true,
      parseInput: rawInput => DeleteCalendarEventInputSchema.parse(rawInput),
      async execute(context, rawInput, options) {
        const parsed = DeleteCalendarEventInputSchema.safeParse(rawInput)
        if (!parsed.success) return { ok: false, error: { code: 'invalid_request', message: '删除日程参数无效', retryable: false } }
        if (!options.operationId.trim()) return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
        if (!options.confirmationReceiptId?.trim()) {
          return { ok: false, error: { code: 'forbidden', message: '删除日程必须通过用户确认门', retryable: false } }
        }
        return deleteEvent(context, parsed.data, {
          operationId: options.operationId,
          confirmationReceiptId: options.confirmationReceiptId,
          signal: options.signal,
        })
      },
    })
  }

  return tools
}
