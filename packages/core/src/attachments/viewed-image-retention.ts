import { lstat, opendir, realpath, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { sql, type Kysely } from 'kysely'
import { removeLocalFile } from '@gugu/fs/node'
import { CHAT_ATTACHMENT_DIRECTORY } from '@gugu/agent/attachments/staging'
import type { Database } from '../data/schema.js'
import { CoreError } from '../contracts/index.js'

const day = 86_400_000
const capacity = 512 * 1024 * 1024
const marker = '.view-media-'
const webOwner = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
type Backend = 'sqlite' | 'postgres'

export function previewMarker(target: string) {
  return marker + target
}

function validKey(key: string, owner?: string) {
  const parts = key.split('/')
  if (parts.length === 2) return parts[0] === CHAT_ATTACHMENT_DIRECTORY && /^[a-f0-9]{32}$/.test(parts[1]!)
  return parts.length === 3 && webOwner.test(parts[0]!) && (!owner || owner === parts[0])
    && parts[1] === CHAT_ATTACHMENT_DIRECTORY && /^[a-f0-9]{16}\.(jpg|png|webp|gif)$/.test(parts[2]!)
}

async function directory(root: string, segments: string[]) {
  let dir = await realpath(root)
  for (const segment of segments) {
    dir = join(dir, segment)
    if (!(await lstat(dir)).isDirectory()) throw new Error('附件目录无效')
  }
  return dir
}

function missing(error: unknown) { return (error as NodeJS.ErrnoException)?.code === 'ENOENT' }

/** 调用方已确认引用解除。只允许常规附件文件，不沿符号链接递归删除。 */
export async function removeChatImageFile(root: string, key: string) {
  const parts = key.split('/')
  const image = validKey(key)
  if (!image && !(parts.length === 3 && webOwner.test(parts[0]!) && parts[1] === CHAT_ATTACHMENT_DIRECTORY
    && /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9]+)?$/.test(parts[2]!))) return false
  const name = parts.pop()!
  for (const file of image ? [name, previewMarker(name)] : [name]) {
    try {
      if (process.platform === 'linux') await removeLocalFile(root, [...parts, file].join('/'))
      else {
        const path = join(await directory(root, parts), file)
        if (!(await lstat(path)).isFile()) throw new Error('附件类型无效')
        await unlink(path)
      }
    } catch (error) { if (!missing(error)) throw error }
  }
  return true
}

export function fresh(backend: Backend) {
  return backend === 'sqlite' ? sql`julianday(created_at)>julianday('now','-30 days')`
    : sql`created_at>CURRENT_TIMESTAMP - interval '720 hours'`
}

// 工具缓存不参与最近附件排序，attached_at 记录最近访问，created_at 保持固定到期时间。
export async function touchViewedImage<DB>(db: Kysely<DB>, backend: Backend, owner: string, id: string) {
  const result = await sql`UPDATE chat_attachments SET attached_at=CURRENT_TIMESTAMP
    WHERE user_id=${owner} AND attach_id=${id} AND extra->>'viewMedia' IS NOT NULL AND ${fresh(backend)}`.execute(db)
  if (!result.numAffectedRows) throw new CoreError('not_found', '预览已过期')
}

export async function trimViewedImages(tx: Kysely<Database>, backend: Backend, owner: string, incoming = 0) {
  if (incoming > capacity) throw new Error('图片超出预览容量')
  if (backend === 'postgres') await sql`SELECT pg_advisory_xact_lock(hashtextextended(${owner},0))`.execute(tx)
  const { rows } = await sql<{ attach_id: string; storage_key: string; size: string | number; fresh: boolean | number }>`
    SELECT attach_id,storage_key,size,${fresh(backend)} AS fresh FROM chat_attachments
    WHERE user_id=${owner} AND state='attached' AND extra->>'viewMedia' IS NOT NULL
    ORDER BY attached_at ASC,created_at ASC,attach_id ASC`.execute(tx)
  let used = rows.reduce((n, row) => n + (row.fresh ? Number(row.size) : 0), incoming)
  const keys: string[] = []
  for (const row of rows) {
    if (row.fresh && used <= capacity) continue
    const removed = await sql`DELETE FROM chat_attachments WHERE user_id=${owner} AND attach_id=${row.attach_id}
      AND extra->>'viewMedia' IS NOT NULL`.execute(tx)
    if (!removed.numAffectedRows) continue
    if (row.fresh) used -= Number(row.size)
    if (validKey(row.storage_key, owner)) keys.push(row.storage_key)
  }
  return keys
}

export async function reclaimViewedImage(db: Kysely<Database>, root: string, key: string) {
  const { rows } = await sql`SELECT 1 FROM chat_attachments WHERE storage_key=${key} LIMIT 1`.execute(db)
  if (!rows.length) await removeChatImageFile(root, key)
}

// 只扫描由预览写入器创建的标记。保留一天宽限期，避免碰到尚未提交的文件。
async function sweepDirectory(db: Kysely<Database>, root: string, parts: string[]) {
  try {
    const dir = await directory(root, parts)
    const prefix = parts.join('/') + '/'
    const referenced = new Set((await sql<{ storage_key: string }>`SELECT storage_key FROM chat_attachments
      WHERE extra->>'viewMedia' IS NOT NULL ${parts.length === 2 ? sql`AND user_id=${parts[0]}` : sql``}`.execute(db)).rows.map(row => row.storage_key))
    for await (const entry of await opendir(dir)) {
      if (!entry.isFile() || !entry.name.startsWith(marker)) continue
      const key = prefix + entry.name.slice(marker.length)
      if (!validKey(key) || referenced.has(key)) continue
      const stat = await lstat(join(dir, entry.name)).catch(() => null)
      if (stat && stat.mtimeMs < Date.now() - day) await reclaimViewedImage(db, root, key)
    }
  } catch (error) { if (!missing(error)) throw error }
}

export async function sweepViewedImages(db: Kysely<Database>, root: string, backend: Backend) {
  const { rows } = await sql<{ user_id: string }>`SELECT DISTINCT user_id FROM chat_attachments
    WHERE state='attached' AND extra->>'viewMedia' IS NOT NULL`.execute(db)
  for (const { user_id } of rows) {
    const keys = await db.transaction().execute(tx => trimViewedImages(tx, backend, user_id))
    for (const key of keys) await reclaimViewedImage(db, root, key)
  }
  if (backend === 'sqlite') return sweepDirectory(db, root, [CHAT_ATTACHMENT_DIRECTORY])
  for await (const entry of await opendir(root)) {
    if (entry.isDirectory() && webOwner.test(entry.name)) await sweepDirectory(db, root, [entry.name, CHAT_ATTACHMENT_DIRECTORY])
  }
}

export function startViewedImageMaintenance(db: Kysely<Database>, root: string, backend: Backend) {
  let pending: Promise<void> | undefined
  const run = () => {
    pending ??= sweepViewedImages(db, root, backend).catch(() => { /* 下轮重试，清理不阻塞会话。 */ })
      .finally(() => { pending = undefined })
  }
  const timer = setInterval(run, 60 * 60 * 1000)
  timer.unref()
  run()
  return async () => { clearInterval(timer); await pending }
}
