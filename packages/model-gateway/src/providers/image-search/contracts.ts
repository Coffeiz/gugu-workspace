export type ImageSearchProvider = 'deepseek' | 'qianfan'
export interface ImageSearchInput {
  query?: string
  image?: Uint8Array
  region?: { x_min: number; y_min: number; x_max: number; y_max: number }
  count: number
}
export function imageSearchProvider(value: unknown): ImageSearchProvider | undefined {
  if (value === 'baidu_qianfan' || value === 'baidu') return 'qianfan'
  if (value === 'qianfan' || value === 'deepseek') return value
  return undefined
}

export function imageSearchHttpError(status: number) {
  if (status === 401 || status === 403) return 'upstream_auth'
  if (status === 402) return 'upstream_balance'
  if (status === 408 || status === 504) return 'upstream_timeout'
  if (status === 429) return 'upstream_rate_limited'
  if (status >= 500) return 'upstream_unavailable'
  if ([400, 413, 415, 422].includes(status)) return 'upstream_invalid_input'
  return 'upstream_rejected'
}
