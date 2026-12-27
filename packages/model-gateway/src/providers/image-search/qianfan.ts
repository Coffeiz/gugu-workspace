import { imageSearchHttpError } from './contracts.js'
import { base64 } from './encoding.js'
import type { Json, JsonObject, ProviderDriverDependencies, ProviderHttpRequest } from '../contracts.js'
import { ProviderError } from '../errors.js'
import { normalizedApiKey } from '../diagnostics.js'
import { object } from '../values.js'
import { readSearchResponse } from '../search/http.js'
import { limitSearchResult } from '../search/limits.js'

function preferred(value: Json | undefined, fallback: Json | undefined): Json {
  return value || fallback || null
}

/** BYOK 百度相似图探测复用生产 Provider Transport，不跟随重定向并限制响应体积。 */
export async function qianfanImageSearch(
  rawApiKey: string, image: Uint8Array, count: number,
  dependencies: ProviderDriverDependencies, signal: AbortSignal, timeoutMs = 30_000,
  options: { preserveUnknownOutcome?: boolean } = {},
): Promise<JsonObject> {
  let apiKey: string
  try { apiKey = normalizedApiKey(rawApiKey) }
  catch { return { error_code: 'invalid_api_key' } }
  if (!apiKey) return { error_code: 'invalid_api_key' }

  const request: ProviderHttpRequest = {
    url: 'https://qianfan.baidubce.com/v2/tools/image_similar_info',
    method: 'POST', timeoutMs,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: { image: base64(image), count },
  }
  let response
  try { response = await dependencies.transport.request(request, signal) }
  catch (error) {
    signal.throwIfAborted()
    if (options.preserveUnknownOutcome && (!(error instanceof ProviderError) || error.options.requestStarted !== false)) throw error
    return { error_code: error instanceof ProviderError && error.code === 'timeout' ? 'upstream_timeout' : 'upstream_error' }
  }

  if (response.status !== 200) {
    await response.cancel()
    return { error_code: imageSearchHttpError(response.status) }
  }

  const data = await readSearchResponse(response, '百度相似图搜索', signal)
  if (data.error) return { error_code: 'upstream_response' }
  const nestedResult = object(data.result)
  const resultData = data.result !== null && typeof data.result === 'object' && !Array.isArray(data.result)
    ? nestedResult : data
  const resData = object(resultData.res_data)
  const rawItems = resData?.res_items
  if (!rawItems || typeof rawItems !== 'object') return { error_code: 'upstream_response' }
  const items: Json[] = Array.isArray(rawItems) ? rawItems : Object.values(rawItems)
  const results: Json[] = items.slice(0, Math.max(0, Math.trunc(count))).flatMap(value => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return []
    const item = object(value)
    return [{
      title: item.title ?? null,
      site_name: item.site_name ?? null,
      source_url: preferred(item.fromurl, item.result_page),
      image_url: item.objurl ?? null,
      detail_url: preferred(item.detail_page, item.result_page),
      similarity: item.sim_level ?? null,
      width: item.width ?? null,
      height: item.height ?? null,
    }]
  })
  const report = limitSearchResult({ request_id: data.requestId || resultData.requestId || null, count: results.length, results,
    ...(data._gugu_search_limits ? { _gugu_search_limits: data._gugu_search_limits } : {}),
  })
  report.count = Array.isArray(report.results) ? report.results.length : 0
  return report
}
