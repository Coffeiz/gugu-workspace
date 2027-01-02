import { MAX_IMAGES_PER_REQUEST } from '../context/history/image-replay.js'

export interface FittedImageFile {
  readonly handle: {
    stat(): Promise<{
      isFile(): boolean
      size: number
      dev: number
      ino: number
      mtimeMs: number
      ctimeMs: number
    }>
    readFile(options: { signal: AbortSignal }): Promise<Uint8Array>
    close(): Promise<void>
  }
}

export interface FittedImageValue {
  readonly bytes: Uint8Array
  readonly mime: string
}

/**
 * 桌面端与 Web Host 共用的历史/当前轮图片安全读取与缩放缓存：
 * 按文件 stat 指纹（dev/ino/size/mtimeMs/ctimeMs）复用已缩放结果，避免跨轮重复缩放导致字节波动。
 * 默认最多缓存 20 项、32 MiB，任一预算不足时按最近最少使用顺序淘汰。
 */
export function createFittedImageCache<T extends FittedImageValue = FittedImageValue>(
  maxEntries = MAX_IMAGES_PER_REQUEST,
  maxBytes = 32 * 1024 * 1024,
) {
  const limit = Math.max(1, Math.floor(maxEntries))
  let usedBytes = 0
  const entries = new Map<string, { stamp: string; image: T }>()

  return {
    async readAndFit(input: {
      key: string
      expectedSize: number
      open: () => Promise<FittedImageFile | null>
      fit: (bytes: Buffer, signal: AbortSignal) => Promise<T | null>
      signal: AbortSignal
    }): Promise<T | null> {
      const opened = await input.open()
      if (!opened) return null
      let bytes: Uint8Array
      let stamp: string
      try {
        const info = await opened.handle.stat()
        if (!info.isFile() || info.size !== input.expectedSize) return null
        stamp = [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':')
        input.signal.throwIfAborted()
        const cached = entries.get(input.key)
        if (cached?.stamp === stamp) {
          entries.delete(input.key)
          entries.set(input.key, cached)
          return cached.image
        }
        bytes = await opened.handle.readFile({ signal: input.signal })
        if (bytes.byteLength !== input.expectedSize) return null
      } finally {
        await opened.handle.close()
      }
      const image = await input.fit(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), input.signal)
      input.signal.throwIfAborted()
      if (image && image.bytes.byteLength <= maxBytes) {
        const previous = entries.get(input.key)
        if (previous) {
          entries.delete(input.key)
          usedBytes -= previous.image.bytes.byteLength
        }
        while (entries.size >= limit || usedBytes + image.bytes.byteLength > maxBytes) {
          const oldest = entries.keys().next().value
          if (oldest === undefined) break
          usedBytes -= entries.get(oldest)!.image.bytes.byteLength
          entries.delete(oldest)
        }
        entries.set(input.key, { stamp, image })
        usedBytes += image.bytes.byteLength
      }
      return image
    },
  }
}
