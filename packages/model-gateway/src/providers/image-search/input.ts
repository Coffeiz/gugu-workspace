import type { ProviderTransport } from '../contracts.js'
import { imageSize } from 'image-size'

const MAX_SEARCH_IMAGE_BYTES = 4 * 1024 * 1024
const tooLarge = { error: '图片超过 4 MiB 限制' }
type SearchImage = { bytes: Buffer } | { error: string }

export async function readPublicSearchImage(transport: ProviderTransport, rawUrl: string, signal: AbortSignal): Promise<SearchImage> {
  const invalid = { error: '网络图片下载失败，无法进行图片搜索' }
  try {
    const url = /^[a-z][a-z0-9+.-]*:\/\//iu.test(rawUrl) ? rawUrl : `https://${rawUrl}`
    const response = await transport.request({ url, method: 'GET', headers: {}, timeoutMs: 30_000 }, signal)
    try {
      if (response.status < 200 || response.status >= 300) return invalid
      if (Number(response.headers['content-length'] ?? 0) > MAX_SEARCH_IMAGE_BYTES) return tooLarge
      const chunks: Uint8Array[] = []
      let total = 0
      for await (const chunk of response.body) {
        signal.throwIfAborted()
        total += chunk.byteLength
        if (total > MAX_SEARCH_IMAGE_BYTES) return tooLarge
        chunks.push(chunk)
      }
      signal.throwIfAborted()
      return { bytes: Buffer.concat(chunks, total) }
    } finally { await response.cancel() }
  } catch {
    signal.throwIfAborted()
    return invalid
  }
}


export function validateImageSize(bytes: Uint8Array, deepseek: boolean) {
  if (bytes.length > MAX_SEARCH_IMAGE_BYTES) return tooLarge.error
  try {
    const header = imageSize(bytes)
    if (header.type !== 'jpg' && header.type !== 'png') return '图片实际格式不是 JPG 或 PNG'
    if (!header.width || !header.height || header.width * header.height > 16_000_000 ||
      (deepseek && [header.width, header.height].some(n => n < 10 || n > 8192))) return '图片尺寸超出解析限制'
    return null
  } catch { return '图片内容无法解析' }
}
