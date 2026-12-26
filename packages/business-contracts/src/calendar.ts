import { z } from 'zod'
import { BUSINESS_PROTOCOL_VERSION, type BusinessExecutionContext } from './auth.js'
import type { BusinessCallResult } from './projects.js'

export const CALENDAR_LIST_EVENTS_METHOD = 'calendar.events.list' as const
export const CALENDAR_CREATE_EVENT_METHOD = 'calendar.events.create' as const

export const CalendarEventTypeSchema = z.enum(['event', 'deadline'])
export type CalendarEventType = z.infer<typeof CalendarEventTypeSchema>

export const CalendarEventSummarySchema = z.strictObject({
  id: z.number().int().positive().safe(),
  title: z.string().min(1).max(300),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().max(5).nullable(),
  endTime: z.string().max(5).nullable(),
  type: z.string().max(50),
  projectId: z.number().int().positive().safe().nullable(),
  description: z.string().nullable(),
  version: z.number().int().nonnegative().safe(),
})
export type CalendarEventSummary = z.infer<typeof CalendarEventSummarySchema>

export const ListCalendarEventsInputSchema = z.strictObject({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  type: CalendarEventTypeSchema.optional(),
  limit: z.number().int().min(1).max(200).default(50),
})
export type ListCalendarEventsInput = z.infer<typeof ListCalendarEventsInputSchema>

export const ListCalendarEventsOutputSchema = z.strictObject({
  events: z.array(CalendarEventSummarySchema),
})
export type ListCalendarEventsOutput = z.infer<typeof ListCalendarEventsOutputSchema>

export const CreateCalendarEventInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(300),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  type: CalendarEventTypeSchema.default('event'),
  projectId: z.number().int().positive().safe().nullable().optional(),
  description: z.string().max(4000).nullable().optional(),
})
export type CreateCalendarEventInput = z.infer<typeof CreateCalendarEventInputSchema>

export const CreateCalendarEventOutputSchema = z.strictObject({
  eventId: z.number().int().positive().safe(),
  title: z.string().min(1).max(300),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  version: z.number().int().nonnegative().safe(),
})
export type CreateCalendarEventOutput = z.infer<typeof CreateCalendarEventOutputSchema>

/** 日历业务切片端口：由 Core / 宿主实现，Agent 工具只依赖此契约。 */
export interface CalendarBusinessPort {
  listEvents(
    context: BusinessExecutionContext,
    input: ListCalendarEventsInput,
    options?: { signal?: AbortSignal },
  ): Promise<BusinessCallResult<ListCalendarEventsOutput>>
  createEvent(
    context: BusinessExecutionContext,
    input: CreateCalendarEventInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<CreateCalendarEventOutput>>
}

export const CALENDAR_SLICE_METHODS = {
  protocolVersion: BUSINESS_PROTOCOL_VERSION,
  listEvents: CALENDAR_LIST_EVENTS_METHOD,
  createEvent: CALENDAR_CREATE_EVENT_METHOD,
} as const
