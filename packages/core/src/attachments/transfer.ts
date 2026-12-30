import { ATTACHMENT_MAX_BYTES } from '@gugu/agent/attachments/limits'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, realpath, unlink, type FileHandle } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { imageSize } from 'image-size'
import { sql, type Kysely } from 'kysely'
import { openLocalFile } from '@gugu/fs/node'
import { CHAT_ATTACHMENT_TEXT_INJECT_MAX } from '@gugu/agent/attachments/current-turn'
import { assertChatAttachmentCapacity, CHAT_ATTACHMENT_DIRECTORY, chatAttachmentStorageKey, classifyChatAttachment, parseChatAttachmentFilename } from '@gugu/agent/attachments/staging'
export { transferIssue } from '@gugu/agent/attachments/transfer'
import { TransferInputError, transferItems, type TransferFile } from '@gugu/agent/attachments/transfer'
import type { RunIdentity } from '@gugu/agent/models'
import type { Database } from '../data/schema.js'

type Db = Kysely<Database>
export type TransferStorage = { db: Db; root: string; backend: 'sqlite' | 'postgres' }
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

export function transferDigest(files?: TransferFile[]) {
  if (!files?.length) return undefined
  // 保留原有 JSON 摘要，逐项写入，避免再复制整批 Base64。
  const hash = createHash('sha256').update('[')
  for (const [index, file] of files.entries()) {
    if (index) hash.update(',')
    hash.update('[').update(JSON.stringify(file.name)).update(',"').update(file.data).update('"]')
  }
  return hash.update(']').digest('hex')
}

// 只在目标归属、忙碌和防重检查通过后调用。事务失败时先核对是否实际提交，再清理未绑定副本。
export async function withTransferStorage<T>(storage: TransferStorage, ownerId: string, files: TransferFile[] | undefined,
  signal: AbortSignal, run: (attach: (tx: Db, messageId: number) => Promise<TransferFile[] | undefined>) => Promise<T>) {
  const { db, root, backend } = storage
  const desktop = backend === 'sqlite'
  const owner = desktop ? ownerId.replaceAll('-', '') : ownerId
  const written: { id: string; path: string }[] = []
  try {
    return await run(async (tx, messageId) => {
      if (!files?.length) return
      if (!root || !Number.isSafeInteger(messageId) || messageId < 1) throw unavailable()
      if (!desktop) await sql`SELECT pg_advisory_xact_lock(hashtextextended(${owner},0))`.execute(tx)
      const { rows: [capacity] } = await sql<{ used: number }>`SELECT coalesce(sum(size),0) AS used FROM chat_attachments
        WHERE user_id=${owner} AND state IN ('draft','attached') AND extra->>'viewMedia' IS NULL`.execute(tx)
      assertChatAttachmentCapacity(Number(capacity?.used), files.reduce((size, f) => size + Buffer.byteLength(f.data, 'base64'), 0))
      const cards = []
      const copies = []
      const base = await realpath(root)
      let dir = base
      for (const part of desktop ? [CHAT_ATTACHMENT_DIRECTORY] : [owner, CHAT_ATTACHMENT_DIRECTORY]) {
        if (part !== CHAT_ATTACHMENT_DIRECTORY && !/^[0-9a-f-]{36}$/u.test(part)) throw unavailable()
        dir = join(dir, part)
        await mkdir(dir, { recursive: true, mode: 0o700 })
        if (!(await lstat(dir)).isDirectory() || await realpath(dir) !== dir) throw unavailable()
      }
      for (const file of files) {
        signal.throwIfAborted()
        const { name, ext } = parseChatAttachmentFilename(file.name)
        const id = randomUUID().replaceAll('-', '').slice(0, desktop ? 32 : 16)
        const key = desktop ? CHAT_ATTACHMENT_DIRECTORY + '/' + id : chatAttachmentStorageKey(owner, id, ext)
        const path = join(base, key)
        const handle = await open(path, 'wx', 0o600)
        written.push({ id, path })
        const bytes = Buffer.from(file.data, 'base64')
        try { await handle.writeFile(bytes, { signal }) } finally { await handle.close() }
        await sql`INSERT INTO chat_attachments
          (attach_id,user_id,message_id,storage_key,name,ext,mime,kind,size,state,created_at,attached_at)
          VALUES (${id},${owner},${messageId},${key},${name},${ext},${file.mime},${file.kind},${bytes.length},'attached',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`.execute(tx)
        cards.push({ attach_id: id, name, ext, kind: file.kind, mime: file.mime, size: bytes.length, size_bytes: bytes.length, upload: true })
        copies.push({ ...file, id, data: file.kind === 'text' ? bytes.subarray(0, (CHAT_ATTACHMENT_TEXT_INJECT_MAX + 1) * 4).toString('base64') : '' })
      }
      const saved = await sql`UPDATE agent_messages SET files=${JSON.stringify(cards)}
        WHERE id=${messageId} AND origin='agent' AND session_id IN (SELECT id FROM agent_sessions WHERE user_id=${owner}) RETURNING id`.execute(tx)
      if (!saved.rows.length) throw unavailable()
      signal.throwIfAborted()
      return copies
    })
  } catch (error) {
    for (const { id, path } of written) {
      const check = await sql`SELECT 1 FROM chat_attachments WHERE user_id=${owner} AND attach_id=${id}`.execute(db)
      if (!check.rows.length) await unlink(path)
    }
    throw error
  }
}

export type TransferDelivery = {
  digest: string
  save(tx: Db, recipient: RunIdentity): Promise<TransferFile[]>
}

export function subagentTransfer(storage: TransferStorage, sender: RunIdentity, files: TransferFile[],
  attach: (tx: Db, messageId: number) => Promise<TransferFile[] | undefined>, message: string): TransferDelivery {
  return {
    digest: transferDigest(files)!,
    async save(tx, recipient) {
      if (recipient.ownerId !== sender.ownerId) throw unavailable()
      const owner = storage.backend === 'sqlite' ? sender.ownerId.replaceAll('-', '') : sender.ownerId
      const session = Number(recipient.sessionId)
      const { rows: [row] } = await sql<{ last_message_seq: number }>`UPDATE agent_sessions
        SET last_message_seq=last_message_seq+1 WHERE id=${session} AND user_id=${owner}
        RETURNING last_message_seq`.execute(tx)
      if (!row) throw unavailable()
      const content = [{ type:'agent-message', from_session_id:Number(sender.sessionId), from_session_title:'智能体',
        sent_at:new Date().toISOString() }, { type:'text', text:message }]
      const { rows: [saved] } = await sql<{id:number}>`INSERT INTO agent_messages
        (session_id,message_seq,role,content,content_json,origin,run_id,created_at,sent_at)
        VALUES(${session},${row.last_message_seq},'user',${message},${JSON.stringify(content)},'agent',
        ${'report:' + randomUUID()},CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id`.execute(tx)
      if (!saved) throw unavailable()
      return (await attach(tx, Number(saved.id)))!
    },
  }
}
