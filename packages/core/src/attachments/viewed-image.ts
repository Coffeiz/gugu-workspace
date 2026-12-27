import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { sql, type Kysely } from 'kysely'
import { fresh, previewMarker, reclaimViewedImage, touchViewedImage, trimViewedImages } from './viewed-image-retention.js'
import { CHAT_ATTACHMENT_DIRECTORY, chatAttachmentStorageKey } from '@gugu/agent/attachments/staging'
import type { createViewMediaTool } from '@gugu/agent/tools/files/view-media'
import { dataContext } from '../contracts/index.js'
import type { Database } from '../data/schema.js'

type CachePreview = NonNullable<Parameters<typeof createViewMediaTool>[0]['cachePreview']>

/** 仅保存工具已经授权读取的图片。随本轮消息清理，不写入用户消息的 files。 */
export function createViewedImageCache(db: Kysely<Database>, root: string, backend: 'sqlite' | 'postgres'): CachePreview {
  const desktop = backend === 'sqlite'
  return async (identity, image, signal) => {
    signal.throwIfAborted()
    const ownerId = dataContext(identity.ownerId).ownerId
    const owner = desktop ? ownerId.replaceAll('-', '') : ownerId
    const digest = createHash('sha256').update(image.bytes).digest('hex')
    const ext = image.mime === 'image/jpeg' ? 'jpg' : image.mime.slice(6)
    const id = randomUUID().replaceAll('-', '').slice(0, desktop ? 32 : 16)
    const key = desktop ? `${CHAT_ATTACHMENT_DIRECTORY}/${id}` : chatAttachmentStorageKey(owner, id, ext)
    let created: string | undefined
    let marked: string | undefined
    let removed: string[] = []
    try {
      const result = await db.transaction().execute(async tx => {
        if (!desktop) await sql`SELECT pg_advisory_xact_lock(hashtextextended(${owner},0))`.execute(tx)
        const runs = desktop ? sql`agent_run_admissions` : sql`agent_run_dispatch`
        const anchor = desktop ? sql`r.user_message_id` : sql`r.message_id`
        const { rows: [message] } = await sql<{ id: number }>`SELECT m.id FROM ${runs} r
          JOIN agent_messages m ON m.id=${anchor} AND m.session_id=r.session_id
          JOIN agent_sessions s ON s.id=m.session_id AND s.user_id=r.user_id
          WHERE r.user_id=${owner} AND r.session_id=${Number(identity.sessionId)} AND r.run_id=${identity.runId}`.execute(tx)
        if (!message) throw new Error('找不到当前运行的会话消息')
        const { rows: [existing] } = await sql<{ attach_id: string }>`SELECT attach_id FROM chat_attachments
          WHERE user_id=${owner} AND message_id=${message.id} AND state='attached' AND ${fresh(backend)} AND extra->>'viewMedia'=${digest}`.execute(tx)
        if (existing) {
          await touchViewedImage<Database>(tx, backend, owner, existing.attach_id)
          return existing.attach_id
        }
        removed = await trimViewedImages(tx, backend, owner, image.bytes.byteLength)
        signal.throwIfAborted()
        let dir = await realpath(root)
        for (const segment of key.split('/').slice(0, -1)) {
          dir = join(dir, segment)
          await mkdir(dir, { recursive: true, mode: 0o700 })
          if (!(await lstat(dir)).isDirectory()) throw new Error('附件存储目录不可用')
        }
        const target = join(dir, key.split('/').at(-1)!)
        const markerPath = join(dir, previewMarker(key.split('/').at(-1)!))
        const markerFile = await open(markerPath, 'wx', 0o600)
        marked = markerPath
        await markerFile.close()
        const file = await open(target, 'wx', 0o600)
        created = target
        try { await file.writeFile(image.bytes, { signal }) }
        finally { await file.close() }
        await sql`INSERT INTO chat_attachments
          (attach_id,user_id,message_id,storage_key,name,ext,mime,kind,size,img_width,img_height,state,extra,created_at,attached_at)
          VALUES (${id},${owner},${message.id},${key},${'图片.' + ext},${ext},${image.mime},'image',
            ${image.bytes.byteLength},${image.width},${image.height},'attached',${JSON.stringify({ viewMedia: digest })},CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`.execute(tx)
        signal.throwIfAborted()
        return id
      })
      for (const old of removed) await reclaimViewedImage(db, root, old).catch(() => { /* 标记保留至后台回收。 */ })
      return result
    } catch (failure) {
      if (created) await rm(created, { force: true })
      if (marked) await rm(marked, { force: true })
      throw failure
    }
  }
}
