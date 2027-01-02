import type { RunIdentity, ToolCall, ToolResult } from '../../models.js'
import type { ToolScope } from '../contracts.js'
import { readMediaFile, type ReadableMediaFile } from './media-file.js'

export type MediaSource = { path: string } | { attach_id: string }
type Unavailable = Extract<ToolResult, { kind: 'waiting' }> | { error: string } | null
export type OpenMediaSource<File extends ReadableMediaFile = ReadableMediaFile> =
  (source: MediaSource, scope: ToolScope, call: ToolCall) => Promise<File | Unavailable>

export interface MediaReaders<File extends ReadableMediaFile> {
  openPath(identity: RunIdentity, path: string, signal: AbortSignal, scope: ToolScope, call: ToolCall): Promise<File | Unavailable>
  openAttachment?(identity: RunIdentity, id: string, signal: AbortSignal): Promise<File | null>
}

/** 宿主负责授权和打开文件。调用方负责消费或关闭句柄，公网 URL 另走安全出口。 */
export function bindMediaSource<File extends ReadableMediaFile>(readers: MediaReaders<File>): OpenMediaSource<File> {
  return async (source, scope, call) => {
    const { identity, signal } = scope
    signal.throwIfAborted()
    if ('path' in source) return readers.openPath(identity, source.path, signal, scope, call)
    return readers.openAttachment?.(identity, source.attach_id, signal) ?? null
  }
}

export async function readMediaSource(open: OpenMediaSource, source: MediaSource, scope: ToolScope, call: ToolCall, limit: number) {
  const file = await open(source, scope, call)
  if (!file || 'kind' in file || 'error' in file) return file
  return { bytes: await readMediaFile(file, limit, scope.signal) }
}
