import type { JsonObject, ProviderDriverDependencies } from '../contracts.js'
import { normalizedApiKey } from '../diagnostics.js'
import { ProviderError } from '../errors.js'
import { object } from '../values.js'
import { readSearchResponse } from '../search/http.js'
import { limitSearchResult } from '../search/limits.js'
import { imageSearchHttpError, type ImageSearchInput } from './contracts.js'
import { base64 } from './encoding.js'
import { deepseekSearchUrl } from '../deepseek/search.js'

function link(value: unknown) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return value
  } catch { /* 无效外链不进入结果 */ }
  return null
}

export async function deepseekImageSearch(rawKey: string, input: ImageSearchInput, deps: ProviderDriverDependencies,
  signal: AbortSignal, timeoutMs: number, preserveUnknownOutcome: boolean): Promise<JsonObject> {
  let key
  try { key = normalizedApiKey(rawKey) } catch { return { error_code: 'invalid_api_key' } }
  if (!key) return { error_code: 'invalid_api_key' }
  const body = {
    type: input.image ? 'image_to_image' : 'text_to_image',
    count: input.count,
    ...(input.query ? { query: input.query } : {}),
    ...(input.image ? { image: { base64: base64(input.image), ...(input.region ? { region: input.region } : {}) } } : {}),
  }
  let response
  try {
    response = await deps.transport.request({ url: deepseekSearchUrl, method: 'POST', timeoutMs,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body }, signal)
  } catch (error) {
    signal.throwIfAborted()
    if (preserveUnknownOutcome && (!(error instanceof ProviderError) || error.options.requestStarted !== false)) throw error
    return { error_code: error instanceof ProviderError && error.code === 'timeout' ? 'upstream_timeout' : 'upstream_error' }
  }
  if (response.status !== 200) {
    await response.cancel()
    return { error_code: imageSearchHttpError(response.status) }
  }
  const data = await readSearchResponse(response, 'DeepSeek 图片搜索', signal)
  if (data.error || !Array.isArray(data.results) || data.type !== body.type) return { error_code: 'upstream_response' }
  const results = data.results.slice(0, input.count).flatMap(value => {
    const row = object(value), image = object(row.image)
    const source = link(row.url), url = link(image.originurl) ?? link(image.url)
    if (!source && !url) return []
    return [{ title: typeof row.title === 'string' ? row.title : null, source_url: source, image_url: url,
      snippet: typeof row.snippet === 'string' ? row.snippet : null }]
  })
  const report = limitSearchResult({ count: results.length, results,
    ...(data._gugu_search_limits ? { _gugu_search_limits: data._gugu_search_limits } : {}) })
  report.count = Array.isArray(report.results) ? report.results.length : 0
  return report
}
