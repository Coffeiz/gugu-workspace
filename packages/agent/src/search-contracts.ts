import { z } from 'zod'

export const desktopDeepResearchInput = z.object({
  operation_id: z.string().uuid(),
  reconcile_only: z.literal(true).optional(),
  query: z.string().trim().min(1).max(2_000),
  max_results: z.number().int().min(1).max(20).optional(),
  depth: z.enum(['basic', 'advanced']).optional(),
}).strict()

export const desktopDeepResearchResult = z.union([
  z.object({ kind: z.literal('unknown') }).strict(),
  z.object({
    kind: z.literal('completed'),
    successful: z.boolean(),
    mutated: z.boolean(),
    value: z.unknown(),
  }).strict(),
])

export const MAX_DESKTOP_SEARCH_IMAGE_BYTES = 4 * 1024 * 1024
export const MAX_DESKTOP_SEARCH_IMAGE_BASE64 = Math.ceil(MAX_DESKTOP_SEARCH_IMAGE_BYTES / 3) * 4

const coordinate = z.number().min(0).max(1)
export const imageSearchRegion = z.object({
  x_min: coordinate, x_max: coordinate, y_min: coordinate, y_max: coordinate,
}).strict().refine(r => r.x_min < r.x_max && r.y_min < r.y_max)
export const imageSearchQuery = z.string().trim().min(1).max(2000)
const imageSearchFields = {
  query: imageSearchQuery.optional(),
  region: imageSearchRegion.optional(),
  operation_id: z.string().uuid(),
  reconcile_only: z.literal(true).optional(),
  max_results: z.number().int().min(1).max(20).optional(),
}
const imageSearchUrl = z.object({
  ...imageSearchFields, image_url: z.string().trim().min(1).max(2_048),
}).strict()
const imageSearchReceipt = z.object({
  ...imageSearchFields, reconcile_only: z.literal(true), image_digest: z.string().regex(/^[a-f0-9]{64}$/u),
}).strict()
export const desktopImageSearchInput = z.union([
  imageSearchUrl, imageSearchReceipt,
  z.object({ ...imageSearchFields, query: imageSearchQuery, region: z.never().optional() }).strict(),
  z.object({
    ...imageSearchFields,
    // 桌面确认的外发目标，仅用于拒绝配置漂移，不能指定路由。
    expected_provider: z.enum(['deepseek', 'qianfan']).optional(),
    image_base64: z.string().min(4).max(MAX_DESKTOP_SEARCH_IMAGE_BASE64)
      .refine(value => {
        if (value.length > MAX_DESKTOP_SEARCH_IMAGE_BASE64 || value.length % 4 !== 0) return false
        const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
        return value.length / 4 * 3 - padding <= MAX_DESKTOP_SEARCH_IMAGE_BYTES
          && /^[A-Za-z0-9+/]+={0,2}$/u.test(value)
      }),
  }).strict(),
])
export const desktopImageSearchHostInput = z.union([
  desktopImageSearchInput,
  z.object({ ...imageSearchFields, attach_id: z.string().regex(/^[0-9a-f]{32}$/u) }).strict(),
])

export type DesktopDeepResearchInput = z.infer<typeof desktopDeepResearchInput>
export type DesktopDeepResearchResult = z.infer<typeof desktopDeepResearchResult>
export type DesktopImageSearchInput = z.infer<typeof desktopImageSearchInput>

export const localImageCredential = z.object({ provider: z.enum(['qianfan', 'deepseek']), key: z.string().min(1) })
export const localResearchCredential = z.object({ provider: z.enum(['tavily', 'baidu', 'you']), key: z.string().min(1) })
export const localSearchReceipts = z.record(z.string(), z.object({ fingerprint: z.string(), outcome: desktopDeepResearchResult.optional() }))
