import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, realpath, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { sql, type Kysely } from 'kysely'
import { CHAT_ATTACHMENT_TEXT_INJECT_MAX } from '@gugu/agent/attachments/current-turn'
import { assertChatAttachmentCapacity, CHAT_ATTACHMENT_DIRECTORY, chatAttachmentStorageKey, parseChatAttachmentFilename } from '@gugu/agent/attachments/staging'
import type { TransferFile, TransferStoragePort, TransferDeliveryPort } from '@gugu/agent/attachments/transfer'
import type { RunIdentity } from '@gugu/agent/models'
import type { Database } from '@gugu/database/schema'

type Db = Kysely<Database>
export type TransferStorage = TransferStoragePort<Db>
const unavailable = () => new Error('无法传递该附件')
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

export type TransferDelivery = TransferDeliveryPort<Db>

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
