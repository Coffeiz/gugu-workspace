import { z } from 'zod'

const id = z.number().int().positive().safe()
const coordinate = z.number().finite()
const side = z.enum(['left', 'right']).optional()
const position = z.strictObject({
  anchor: z.enum(['auto', 'viewport_center', 'near_node', 'viewport_top_left', 'viewport_top_right',
    'viewport_bottom_left', 'viewport_bottom_right']).optional(),
  near_node_id: id.optional(), x: coordinate.optional(), y: coordinate.optional(),
  offset_x: coordinate.optional(), offset_y: coordinate.optional(),
}).optional()
const size = { width: id.optional(), height: id.optional() }

// 发现、主进程和 Worker 使用同一个受限操作集，不接收文件路径或文件引用。
export const externalCanvasBatch = z.strictObject({
  canvas_id: id, request_id: z.string().trim().min(1).max(100),
  operations: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('create_note'), title: z.string().max(200).optional(),
      content: z.string().max(50000), position, ...size }),
    z.strictObject({ kind: z.literal('add_node'), ref_type: z.enum(['project', 'event']), ref_id: id, position }),
    z.strictObject({ kind: z.literal('update_item'), item_id: id, position, ...size,
      x: coordinate.optional(), y: coordinate.optional(), z: coordinate.int().optional(), collapsed: z.boolean().optional() }),
    z.strictObject({ kind: z.literal('remove_item'), item_id: id }),
    z.strictObject({ kind: z.literal('delete_note'), node_id: id }),
    z.strictObject({ kind: z.literal('connect'), source_node_id: id, target_node_id: id, source_side: side, target_side: side }),
  ])).min(1).max(20),
})

export const externalCanvasNote = z.strictObject({ canvas_id: id, node_id: id })

// 布局操作也可能命中文件卡片，仅返回操作编号，不能带出正文预览或文件引用。
export function canvasOperationReceipt(row: Record<string, unknown>) {
  const { index, kind, relation_id, removed_item_id, deleted_node_id, node_id } = row
  const node = row.node as { node_id: number; item_id: number; version: number } | undefined
  return { index, kind, relation_id, removed_item_id, deleted_node_id, node_id: node?.node_id ?? node_id,
    item_id: node?.item_id, version: node?.version }
}
