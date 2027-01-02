import {
  CreateNoteInputSchema,
  NOTE_CREATE_METHOD,
  NOTE_SEARCH_METHOD,
  SearchNotesInputSchema,
  type NoteBusinessPort,
} from '@gugu/business-contracts'
import type { AgentSliceTool } from './index.js'

/** 笔记读写垂直切片工具：仅依赖 @gugu/business-contracts。 */
export function createNoteSliceTools(port: NoteBusinessPort): readonly AgentSliceTool[] {
  const searchNotesTool: AgentSliceTool = {
    name: 'note_search',
    method: NOTE_SEARCH_METHOD,
    description: '在当前账号的笔记中按关键词检索。',
    effect: 'read',
    parseInput(rawInput) {
      return SearchNotesInputSchema.parse(rawInput ?? {})
    },
    async execute(context, rawInput, options) {
      const parsed = SearchNotesInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '检索笔记参数无效', retryable: false } }
      }
      return port.searchNotes(context, parsed.data, { signal: options.signal })
    },
  }

  const createNoteTool: AgentSliceTool = {
    name: 'note_create',
    method: NOTE_CREATE_METHOD,
    description: '新建笔记，要求稳定 operationId 实现幂等去重。',
    effect: 'write',
    parseInput(rawInput) {
      return CreateNoteInputSchema.parse(rawInput)
    },
    async execute(context, rawInput, options) {
      const parsed = CreateNoteInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '新建笔记参数无效', retryable: false } }
      }
      if (!options.operationId.trim()) {
        return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      }
      return port.createNote(context, parsed.data, { operationId: options.operationId, signal: options.signal })
    },
  }

  return [searchNotesTool, createNoteTool]
}
