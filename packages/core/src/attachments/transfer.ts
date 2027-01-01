import { ATTACHMENT_MAX_BYTES } from '@gugu/agent/attachments/limits'
import type { FileHandle } from 'node:fs/promises'
import { basename } from 'node:path'
import { imageSize } from 'image-size'
import { sql } from 'kysely'
import { openLocalFile } from '@gugu/fs/node'
import { CHAT_ATTACHMENT_DIRECTORY, chatAttachmentStorageKey, classifyChatAttachment, parseChatAttachmentFilename } from '@gugu/agent/attachments/staging'
export { transferIssue } from '@gugu/agent/attachments/transfer'
import { TransferInputError, transferItems, type TransferFile } from '@gugu/agent/attachments/transfer'
import type { RunIdentity } from '@gugu/agent/models'
import type { TransferStoragePort } from '@gugu/agent/attachments/transfer'
import type { Kysely } from 'kysely'
import type { Database } from '@gugu/database/schema'
type TransferStorage = TransferStoragePort<Kysely<Database>>
type OpenFile = (path: string) => Promise<{ handle: FileHandle; size: number } | null>
const unavailable = () => new Error('无法传递该附件')
// 单次调用也按单文件预算封顶，防止十项并发占用十倍空间。

// 父身份只由子任务宿主传入，读取时再查当前绑定。外部客户端只读取当前绑定的私有副本。
export async function readTransferFiles(input: unknown, read: OpenFile, signal: AbortSignal,
  source?: { validateImage?: (bytes: Buffer, signal: AbortSignal) => Promise<boolean> } & ((TransferStorage & { identity: RunIdentity; parent?: RunIdentity }) | { received(id: string): Promise<{ name: string; handle: FileHandle; size: number } | null> })): Promise<TransferFile[]> {
  const files: TransferFile[] = []
  let remaining = ATTACHMENT_MAX_BYTES
  for (const [position, item] of transferItems.parse(input).entries()) {
    const index = position + 1
    try {
      signal.throwIfAborted()
      let name: string
      let file: Awaited<ReturnType<OpenFile>>
      if ('path' in item) {
        if (item.path.includes('\\') || item.path.split('/').slice(Number(item.path.startsWith('/')))
          .some(part => !part || part.startsWith('.') || part.includes(':') || /[\x00-\x1f]/u.test(part))) throw new TransferInputError(index, 'invalid_path')
        name = basename(item.path)
        file = await read(item.path)
      } else if (source && 'received' in source) {
        const copy = await source.received(item.attach_id)
        if (!copy) throw unavailable()
        name = copy.name
        file = copy
      } else {
        if (!source) throw unavailable()
        const { identity, db, root, backend, parent } = source
        const owner = backend === 'sqlite' ? identity.ownerId.replaceAll('-', '') : identity.ownerId
        const { rows: [row] } = await sql<{ name:string; ext:string; storage_key:string; size:number }>`
          SELECT a.name,a.ext,a.storage_key,a.size FROM chat_attachments a
          JOIN agent_messages m ON a.message_id=m.id JOIN agent_sessions s ON m.session_id=s.id AND s.user_id=a.user_id
          WHERE a.user_id=${owner} AND a.attach_id=${item.attach_id}
            AND (s.id=${Number(identity.sessionId)} ${parent && parent.ownerId === identity.ownerId ? sql`
              OR (s.id=${Number(parent.sessionId)} AND EXISTS (
                SELECT 1 FROM agent_subagent_bindings b JOIN agent_subagent_deliveries d
                  ON d.owner_id=b.owner_id AND d.parent_session_id=b.parent_session_id AND d.child_run_id=b.current_run_id
                WHERE b.owner_id=${identity.ownerId} AND b.parent_session_id=${parent.sessionId}
                  AND b.child_session_id=${Number(identity.sessionId)} AND b.current_run_id=${identity.runId}
                  AND d.parent_run_id=${parent.runId} AND d.status IN ('queued','running')
              ))` : sql``})
            AND a.state='attached' AND (a.extra IS NULL OR a.extra->>'viewMedia' IS NULL)`.execute(db)
        if (!row || row.storage_key !== (backend === 'sqlite' ? CHAT_ATTACHMENT_DIRECTORY + '/' + item.attach_id
          : chatAttachmentStorageKey(owner, item.attach_id, row.ext))) throw unavailable()
        name = row.name + (row.ext ? '.' + row.ext : '')
        file = await openLocalFile(root, row.storage_key)
        if (file && file.size !== Number(row.size)) { await file.handle.close(); throw unavailable() }
      }
      if (!file) throw unavailable()
      try {
        if (!name || name.length > 255 || /[\\/\x00-\x1f]/u.test(name) || !Number.isSafeInteger(file.size)
          || file.size < 0) throw unavailable()
        if (!file.size) throw new TransferInputError(index, 'file_empty')
        if (file.size > remaining) throw new TransferInputError(index, 'attachment_too_large')
        const before = await file.handle.stat()
        if (!before.isFile() || before.size !== file.size) throw unavailable()
        const bytes = Buffer.alloc(file.size)
        let offset = 0
        while (offset < bytes.length) {
          signal.throwIfAborted()
          const { bytesRead } = await file.handle.read(bytes, offset, bytes.length - offset, offset)
          if (!bytesRead) throw unavailable()
          offset += bytesRead
        }
        const after = await file.handle.stat()
        if (after.size !== before.size || after.ctimeMs !== before.ctimeMs) throw unavailable()
        remaining -= bytes.length
        const snapshot = transferSnapshot(name, bytes, index)
        if (snapshot.kind === 'image') {
          if (!source?.validateImage) throw new TransferInputError(index, 'image_check_failed')
          const valid = await source.validateImage(bytes, signal).catch(() => { throw new TransferInputError(index, 'image_check_failed') })
          if (!valid) throw new TransferInputError(index, 'invalid_image')
        }
        files.push(snapshot)
      } finally { await file.handle.close() }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof TransferInputError) throw error
      throw new TransferInputError(index, 'path' in item ? 'file_unavailable' : 'attachment_unavailable')
    }
  }
  signal.throwIfAborted()
  return files
}

export function transferSnapshot(name: string, bytes: Buffer, index = 1): TransferFile {
  if (!name || name === '.' || name === '..' || /[\\/:\x00-\x1f]/u.test(name) || Buffer.byteLength(name) > 255) throw unavailable()
  const ext = parseChatAttachmentFilename(name).ext.toLowerCase()
  if (ext.length > 16 || !bytes.length || bytes.length > ATTACHMENT_MAX_BYTES) throw unavailable()
  let kind = classifyChatAttachment(ext)
  let mime = 'application/octet-stream'
  if (kind === 'image') {
    let info
    try { info = imageSize(bytes) } catch { throw new TransferInputError(index, 'invalid_image') }
    if (!info.width || !info.height || info.width * info.height > 40000000 ||
        !['png', 'jpg', 'gif', 'webp'].includes(info.type ?? '') || info.type !== (ext === 'jpeg' ? 'jpg' : ext)) throw new TransferInputError(index, 'invalid_image')
    mime = 'image/' + (info.type === 'jpg' ? 'jpeg' : info.type)
  } else if (kind === 'text') {
    if (['pdf','doc','docx','xls','xlsx','ppt','pptx','odt','rtf','ods','odp'].includes(ext)) kind = 'binary'
    else mime = 'text/plain'
  }
  return { name, kind, mime, data: bytes.toString('base64') }
}
