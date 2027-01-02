import type { JsonObject, ProviderDriverDependencies } from '../contracts.js'
import { deepseekImageSearch } from './deepseek.js'
import { qianfanImageSearch } from './qianfan.js'
import { imageSearchProvider, type ImageSearchInput } from './contracts.js'
export * from './contracts.js'

export async function searchImages(provider: string, key: string, input: ImageSearchInput,
  deps: ProviderDriverDependencies, signal: AbortSignal, timeoutMs = 30_000, preserveUnknownOutcome = false): Promise<JsonObject> {
  const kind = imageSearchProvider(provider)
  const { region, count, query, image } = input
  if (!kind || !Number.isInteger(count) || count < 1 || count > 20 ||
      (query !== undefined && (!query.trim() || query.length > 2000)) ||
      (image && (!image.length || image.length > 4 * 1024 * 1024)) ||
      (!image && (!query || region)) || (kind === 'qianfan' && (query || region || !image)) ||
      (region && !(0 <= region.x_min && region.x_min < region.x_max && region.x_max <= 1 &&
        0 <= region.y_min && region.y_min < region.y_max && region.y_max <= 1)))
    return { error_code: 'invalid_input' }
  if (kind === 'deepseek') return deepseekImageSearch(key, input, deps, signal, timeoutMs, preserveUnknownOutcome)
  const result = await qianfanImageSearch(key, input.image!, input.count, deps, signal, timeoutMs, { preserveUnknownOutcome })
  delete result.request_id
  return result
}

// 固定的 64 × 64 棋盘格，不读取用户图片。
const imageSearchProbePng = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAADNSURBVHic7dixCQJRFAVRV7APQzuwEBO7EbuyFEsRDLSDl8kR/kx6WRiGhV3e9npcP7uB0+09zbvn/TDu//78flwXoABaQFMALaApgBbQbMfzZfwP0N/pXz+//BtQAC2gKYAW0BRAC2i27gGLUwAtoCmAFtAUQAtougeM6wIUQAtoCqAFNAXQApruAeO6AAXQApoCaAFNAbSApnvAuC5AAbSApgBaQFMALaDpHjCuC1AALaApgBbQFEALaLoHjOsCFEALaAqgBTQF0AKaLxpTZzkYiH0VAAAAAElFTkSuQmCC'
export function imageSearchProbe(provider: string, key: string, deps: ProviderDriverDependencies, signal: AbortSignal) {
  return searchImages(provider, key, { image: Buffer.from(imageSearchProbePng, 'base64'), count: 1 }, deps, signal)
}

export function imageSearchError(code: string) {
  const messages: Record<string, string> = {
    invalid_input: '当前服务不支持此搜索方式',
    invalid_api_key: '图片搜索 API Key 格式无效，请使用服务提供的 ASCII API Key',
    upstream_invalid_input: '图片搜索服务不接受当前参数或图片，请检查输入',
    upstream_balance: '图片搜索账户余额不足，请检查账户余额',
    upstream_rejected: '图片搜索服务拒绝了请求，请检查服务配置',
    upstream_response: '图片搜索服务返回的数据异常，请稍后重试',
    upstream_timeout: '图片搜索请求超时，请稍后重试',
    upstream_auth: '图片搜索鉴权失败，请检查 API Key',
    upstream_rate_limited: '图片搜索调用频率或额度已用尽，请稍后重试',
    upstream_unavailable: '图片搜索暂时不可用，请稍后重试',
    upstream_error: '图片搜索网络连接失败，请稍后重试',
  }
  return { error_code: code === 'upstream_unavailable' ? 'upstream_error' : code,
    error: messages[code] ?? messages.upstream_error! }
}
