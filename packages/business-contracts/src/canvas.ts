import { z } from 'zod'
import { BUSINESS_PROTOCOL_VERSION, type BusinessExecutionContext } from './auth.js'
import type { BusinessCallResult } from './projects.js'

export const CANVAS_LIST_METHOD = 'canvas.list' as const
export const CANVAS_CREATE_METHOD = 'canvas.create' as const

export const CanvasSummarySchema = z.strictObject({
  id: z.number().int().positive().safe(),
  title: z.string().min(1).max(300),
  projectId: z.number().int().positive().safe().nullable(),
})
export type CanvasSummary = z.infer<typeof CanvasSummarySchema>

export const ListCanvasesInputSchema = z.strictObject({
  projectId: z.number().int().positive().safe().optional(),
})
export type ListCanvasesInput = z.infer<typeof ListCanvasesInputSchema>

export const ListCanvasesOutputSchema = z.strictObject({
  canvases: z.array(CanvasSummarySchema),
})
export type ListCanvasesOutput = z.infer<typeof ListCanvasesOutputSchema>

export const CreateCanvasInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(300),
  projectId: z.number().int().positive().safe().nullable().optional(),
})
export type CreateCanvasInput = z.infer<typeof CreateCanvasInputSchema>

export const CreateCanvasOutputSchema = z.strictObject({
  canvasId: z.number().int().positive().safe(),
  title: z.string().min(1).max(300),
  projectId: z.number().int().positive().safe().nullable(),
})
export type CreateCanvasOutput = z.infer<typeof CreateCanvasOutputSchema>

export interface CanvasBusinessPort {
  listCanvases(
    context: BusinessExecutionContext,
    input: ListCanvasesInput,
    options?: { signal?: AbortSignal },
  ): Promise<BusinessCallResult<ListCanvasesOutput>>
  createCanvas(
    context: BusinessExecutionContext,
    input: CreateCanvasInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<CreateCanvasOutput>>
}

export const CANVAS_SLICE_METHODS = {
  protocolVersion: BUSINESS_PROTOCOL_VERSION,
  list: CANVAS_LIST_METHOD,
  create: CANVAS_CREATE_METHOD,
} as const
