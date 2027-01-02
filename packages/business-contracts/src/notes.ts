import { z } from 'zod'
import { BUSINESS_PROTOCOL_VERSION, type BusinessExecutionContext } from './auth.js'
import type { BusinessCallResult } from './projects.js'

export const NOTE_SEARCH_METHOD = 'notes.search' as const
export const NOTE_CREATE_METHOD = 'notes.create' as const

export const NoteSummarySchema = z.strictObject({
  id: z.number().int().positive().safe(),
  title: z.string().max(300).nullable(),
  contentPlain: z.string(),
  color: z.string().max(300).nullable(),
  version: z.number().int().nonnegative().safe(),
})
export type NoteSummary = z.infer<typeof NoteSummarySchema>

export const SearchNotesInputSchema = z.strictObject({
  query: z.string().trim().max(200).default(''),
  limit: z.number().int().min(1).max(50).default(20),
})
export type SearchNotesInput = z.infer<typeof SearchNotesInputSchema>

export const SearchNotesOutputSchema = z.strictObject({
  notes: z.array(NoteSummarySchema),
})
export type SearchNotesOutput = z.infer<typeof SearchNotesOutputSchema>

export const CreateNoteInputSchema = z.strictObject({
  title: z.string().trim().max(300).nullable().optional(),
  contentMd: z.string().max(100_000),
  color: z.string().max(300).nullable().optional(),
})
export type CreateNoteInput = z.infer<typeof CreateNoteInputSchema>

export const CreateNoteOutputSchema = z.strictObject({
  noteId: z.number().int().positive().safe(),
  title: z.string().max(300).nullable(),
  version: z.number().int().nonnegative().safe(),
})
export type CreateNoteOutput = z.infer<typeof CreateNoteOutputSchema>

export interface NoteBusinessPort {
  searchNotes(
    context: BusinessExecutionContext,
    input: SearchNotesInput,
    options?: { signal?: AbortSignal },
  ): Promise<BusinessCallResult<SearchNotesOutput>>
  createNote(
    context: BusinessExecutionContext,
    input: CreateNoteInput,
    options: { operationId: string; signal?: AbortSignal },
  ): Promise<BusinessCallResult<CreateNoteOutput>>
}

export const NOTE_SLICE_METHODS = {
  protocolVersion: BUSINESS_PROTOCOL_VERSION,
  search: NOTE_SEARCH_METHOD,
  create: NOTE_CREATE_METHOD,
} as const
