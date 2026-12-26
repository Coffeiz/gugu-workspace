import {
  CANVAS_CREATE_METHOD,
  CANVAS_LIST_METHOD,
  CreateCanvasInputSchema,
  ListCanvasesInputSchema,
  type CanvasBusinessPort,
} from '@gugu/business-contracts'
import type { AgentSliceTool } from './index.js'

/** 画布读写垂直切片工具：仅依赖 @gugu/business-contracts。 */
export function createCanvasSliceTools(port: CanvasBusinessPort): readonly AgentSliceTool[] {
  const listCanvasesTool: AgentSliceTool = {
    name: 'canvas_list',
    method: CANVAS_LIST_METHOD,
    description: '列出当前账号的画布。',
    effect: 'read',
    parseInput(rawInput) {
      return ListCanvasesInputSchema.parse(rawInput ?? {})
    },
    async execute(context, rawInput, options) {
      const parsed = ListCanvasesInputSchema.safeParse(rawInput ?? {})
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '查询画布参数无效', retryable: false } }
      }
      return port.listCanvases(context, parsed.data, { signal: options.signal })
    },
  }

  const createCanvasTool: AgentSliceTool = {
    name: 'canvas_create',
    method: CANVAS_CREATE_METHOD,
    description: '新建画布，要求稳定 operationId 实现幂等去重。',
    effect: 'write',
    parseInput(rawInput) {
      return CreateCanvasInputSchema.parse(rawInput)
    },
    async execute(context, rawInput, options) {
      const parsed = CreateCanvasInputSchema.safeParse(rawInput)
      if (!parsed.success) {
        return { ok: false, error: { code: 'invalid_request', message: '新建画布参数无效', retryable: false } }
      }
      if (!options.operationId.trim()) {
        return { ok: false, error: { code: 'invalid_request', message: '写操作缺少稳定 operationId', retryable: false } }
      }
      return port.createCanvas(context, parsed.data, { operationId: options.operationId, signal: options.signal })
    },
  }

  return [listCanvasesTool, createCanvasTool]
}
