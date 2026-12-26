import {
  CALENDAR_CREATE_EVENT_METHOD,
  CALENDAR_LIST_EVENTS_METHOD,
  CreateCalendarEventInputSchema,
  ListCalendarEventsInputSchema,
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

  return [listEventsTool, createEventTool]
}
