import { sweepViewedImages } from '../../../src/attachments/viewed-image-retention.js'
import { createViewedImageCache } from '../../../src/attachments/viewed-image.js'
import { initializeSchema } from '../../../../database/src/migrations/baseline/sqlite.js'
import { logicalMigrations } from '../../../../database/src/migrations/catalog.js'
import { migrateSqliteLogical } from '../../../../database/src/sqlite/logical-migrations.js'
import { withVoiceHistory } from '@gugu/agent/attachments/current-turn'
import SQLite from 'better-sqlite3'
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'kysely'
import { expect, it } from 'vitest'
import { initializeSqlite, openSqliteRuntime } from '../../../src/data/sqlite.js'
import { claimDesktopChatAttachments, createDesktopChatAttachmentStore } from '../../../src/attachments/desktop-store.js'
import { renderOpenaiHistory } from '@gugu/model-gateway/providers/openai/history'
import { restoreHistoryForRequest } from '@gugu/agent/context/history/ordering'
import { createSqliteAgentSessionSource } from '@gugu/agent-host/sqlite/source'
import { createSqliteAgentAdmission } from '@gugu/agent-host/sqlite/admission'
import { createDesktopAgentSession } from '../../../src/sessions/desktop.js'
import { readDesktopAgentMessages } from '@gugu/agent-host/sessions/desktop'

it('本机附件暂存后随消息原子认领、历史可重读且重复消息不会重复消费', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-desktop-attachment-'))
  const path = join(directory, 'core.db')
  try {
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const session = await runtime.db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '合成附件会话'))
      const attachId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
      const store = createDesktopChatAttachmentStore(runtime.db)
      expect(await store.stage(ownerId, { attachId, name: '设计稿', ext: 'txt', mime: 'text/plain', size: 14, voice: false }))
        .toMatchObject({ attach_id: attachId, kind: 'text', size: 14, upload: true })
      await expect(store.download(ownerId, attachId)).rejects.toMatchObject({ code: 'not_found' })
      const admission = createSqliteAgentAdmission(runtime.db)
      const input = { session_id: session.id, message: '请总结附件', client_message_id: 'client:test-1', attachments: [attachId], references: [] }
      const first = await admission.prepare(ownerId, input)
      const attachmentRow = await sql<{ state: string; message_id: number }>`SELECT state,message_id FROM chat_attachments
        WHERE user_id=${ownerId.replaceAll('-', '')} AND attach_id=${attachId}`.execute(runtime.db)
      expect(attachmentRow.rows).toEqual([{ state: 'attached', message_id: first.userMessageId }])
      const message = await sql<{ files: string; references_json: string | null }>`SELECT files,references_json
        FROM agent_messages WHERE id=${first.userMessageId}`.execute(runtime.db)
      expect(JSON.parse(message.rows[0]!.files)).toMatchObject([{ attach_id: attachId, name: '设计稿', size_bytes: 14 }])
      expect(message.rows[0]!.references_json).toBeNull()
      expect(await readDesktopAgentMessages(runtime.db, ownerId, session.id)).toMatchObject([
        { text: '请总结附件', files: [{ attach_id: attachId, size_bytes: 14 }] },
      ])
      await expect(store.download('ffffffff-ffff-4fff-8fff-ffffffffffff', attachId)).rejects.toMatchObject({ code: 'not_found' })
      await expect(store.download(ownerId, attachId)).resolves.toEqual({
        storageKey: `.chat_attachments/${attachId}`, name: '设计稿', ext: 'txt', mime: 'text/plain', size: 14,
      })
      expect(await admission.prepare(ownerId, input)).toMatchObject({ identity: first.identity, userMessageId: first.userMessageId, replay: true })
      await expect(runtime.db.transaction().execute(tx => claimDesktopChatAttachments(tx, ownerId, first.userMessageId + 1, [attachId])))
        .rejects.toMatchObject({ code: 'not_found' })
    } finally { await runtime.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it('录音转写可单独发送并随附件进入会话历史和模型上下文', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-desktop-voice-'))
  const path = join(directory, 'core.db')
  try {
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const session = await runtime.db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '录音会话'))
      const attachId = '0123456789abcdef0123456789abcdef'
      const transcript = '请把例会移到周五'
      await createDesktopChatAttachmentStore(runtime.db).stage(ownerId, {
        attachId, name: '录音', ext: 'wav', mime: 'audio/wav', size: 48, voice: true, transcript,
      })
      const { identity } = await createSqliteAgentAdmission(runtime.db).prepare(ownerId, {
        session_id: session.id, message: '', attachments: [attachId],
      })
      expect(await readDesktopAgentMessages(runtime.db, ownerId, session.id))
        .toMatchObject([{ files: [{ attach_id: attachId, kind: 'voice', transcript }] }])
      const source = createSqliteAgentSessionSource(runtime.db)
      expect(await source.currentTurn(identity))
        .toMatchObject({ currentUser: { message: { content: transcript }, files: [{ transcript }] } })
      const { rows } = await source.historyReader.read({ ownerId: identity.ownerId, sessionId: identity.sessionId })
      const restored = restoreHistoryForRequest(rows[0]!, { userTimezone: 'UTC', formatMessageTime: () => '测试时间' })
      expect(restored).not.toBeNull()
      expect(JSON.stringify(renderOpenaiHistory([restored!]))).not.toContain('语音转写：')
      expect(renderOpenaiHistory([restored!])).toMatchObject([{
        role: 'user', content: expect.arrayContaining([{ type: 'text', text: expect.stringContaining(transcript) }]),
      }])
    } finally { await runtime.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it('仅图片可发送，其他无文字附件被拒绝后仍可继续编辑草稿', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-desktop-image-'))
  const path = join(directory, 'core.db')
  try {
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const session = await runtime.db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '图片会话'))
      const store = createDesktopChatAttachmentStore(runtime.db)
      const admission = createSqliteAgentAdmission(runtime.db)
      const videoId = '0123456789abcdef0123456789abcdef'
      await store.stage(ownerId, { attachId: videoId, name: '视频', ext: 'mp4', mime: 'video/mp4', size: 48, voice: false })
      await expect(admission.prepare(ownerId, { session_id: session.id, message: '', attachments: [videoId] }))
        .rejects.toMatchObject({ code: 'invalid_request' })
      expect(await readDesktopAgentMessages(runtime.db, ownerId, session.id)).toHaveLength(0)
      expect(await store.deleteDraft(ownerId, videoId)).toBe(`.chat_attachments/${videoId}`)

      const attachId = 'ffeeddccbbaa99887766554433221100'
      await store.stage(ownerId, { attachId, name: '图片', ext: 'png', mime: 'image/png', size: 48, voice: false })
      const { identity } = await admission.prepare(ownerId, { session_id: session.id, message: '', attachments: [attachId] })
      expect(await readDesktopAgentMessages(runtime.db, ownerId, session.id))
        .toMatchObject([{ text: '', files: [{ attach_id: attachId, kind: 'image' }] }])
      expect(await createSqliteAgentSessionSource(runtime.db).currentTurn(identity))
        .toMatchObject({ currentUser: { message: { content: expect.stringContaining(attachId) } } })
    } finally { await runtime.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it('升级旧附件表保留记录和字节，拒绝再写旧路径', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'gugu-desktop-attachment-cutover-'))
  const path = join(directory, 'core.db')
  try {
    const old = new SQLite(path)
    const id = 'a'.repeat(32)
    let sessionId: number | bigint
    let ownerId: string
    let owner: string
    try {
      initializeSchema(old)
      migrateSqliteLogical(old, 'apply', logicalMigrations.filter(item => item.id < '0074'))
      ownerId = old.prepare("SELECT value FROM core_runtime_meta WHERE key='owner_id'").pluck().get() as string
      owner = ownerId.replaceAll('-', '')
      sessionId = old.prepare(`INSERT INTO conversation_sessions(user_id,title,title_locked,summary,context_epoch,created_at,updated_at)
        VALUES (?,'合成会话',0,'',1,'2026-01-01','2026-01-01')`).run(owner).lastInsertRowid
      old.prepare(`INSERT INTO chat_attachments(attach_id,user_id,storage_key,name,ext,kind,size,state,created_at)
        VALUES (?,?,?,'旧附件','txt','text',0,'draft','2026-01-01')`).run(id, owner, `agent-attachments/${id}`)
    } finally { old.close() }
    await mkdir(join(directory, 'agent-attachments'))
    await writeFile(join(directory, 'agent-attachments', id), '')
    const upgraded = await openSqliteRuntime(path)
    try {
      expect((await sql`SELECT storage_key FROM chat_attachments`.execute(upgraded.runtime.db)).rows).toEqual([{ storage_key: `.chat_attachments/${id}` }])
      expect(await readFile(join(directory, '.chat_attachments', id), 'utf8')).toBe('')
      expect((await sql`SELECT id FROM agent_sessions WHERE id=${sessionId}`.execute(upgraded.runtime.db)).rows).toHaveLength(1)
      await expect(sql`INSERT INTO chat_attachments(attach_id,user_id,storage_key,name,ext,kind,size,state,created_at)
        VALUES (${id},${owner},${'agent-attachments/' + id},'旧附件','txt','text',0,'draft','2026-01-01')`.execute(upgraded.runtime.db)).rejects.toThrow()
      const store = createDesktopChatAttachmentStore(upgraded.runtime.db)
      expect(await store.deleteDraft(ownerId, id)).toBe(`.chat_attachments/${id}`)
      await store.stage(ownerId, { attachId: id, name: '新附件', ext: 'txt', mime: 'text/plain', size: 5, voice: false })
      expect(await store.deleteDraft(ownerId, id)).toBe(`.chat_attachments/${id}`)
    } finally { await upgraded.runtime.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it('历史已包含语音正文时不重复拼接，引用语音保留来源', () => {
  const transcript = '会不会自动刷新？'
  const file = { kind: 'voice', transcript }
  expect(withVoiceHistory('user', transcript, undefined, [file])).toBeUndefined()
  const blocks = [{ type: 'text', text: transcript }]
  expect(withVoiceHistory('user', '', blocks, [file])).toEqual(blocks)
  expect(withVoiceHistory('user', '回答这条', undefined, [{ ...file, quoted: true }])).toEqual([
    { type: 'text', text: '回答这条' }, { type: 'text', text: '（引用消息的语音内容：）' + transcript },
  ])
})

it('查看图片缓存随运行绑定，重复查看复用且不混入用户发送的附件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gugu-view-image-'))
  const path = join(root, 'core.db')
  try {
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const session = await runtime.db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '图片预览'))
      const { identity } = await createSqliteAgentAdmission(runtime.db).prepare(ownerId, {
        session_id: session.id, message: '查看图片', client_message_id: 'client:view', attachments: [], references: [],
      })
      const cache = createViewedImageCache(runtime.db, root, 'sqlite')
      const image = { bytes: Buffer.from('synthetic'), width: 12, height: 6, mime: 'image/jpeg' }
      const signal = new AbortController().signal
      await expect(cache({ ...identity, sessionId: String(session.id + 1) }, image, signal)).rejects.toThrow()
      const id = await cache(identity, image, signal)
      expect(await cache(identity, image, signal)).toBe(id)
      const store = createDesktopChatAttachmentStore(runtime.db)
      const row = await store.download(ownerId, id)
      expect(await readFile(join(root, row.storageKey))).toEqual(image.bytes)
      await expect(store.download('ffffffff-ffff-4fff-8fff-ffffffffffff', id)).rejects.toMatchObject({ code: 'not_found' })
      expect(JSON.stringify(await readDesktopAgentMessages(runtime.db, ownerId, session.id))).not.toContain(id)
    } finally { await runtime.close() }
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('工具图片按访问顺序淘汰，满 30 天失效，只回收有标记的孤立文件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gugu-image-retention-'))
  const path = join(root, 'core.db')
  try {
    await initializeSqlite(path)
    const { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const { db } = runtime
      const session = await db.transaction().execute(tx => createDesktopAgentSession(tx, ownerId, '预览回收'))
      const { identity } = await createSqliteAgentAdmission(db).prepare(ownerId, {
        session_id: session.id, message: '查看图片', client_message_id: 'client:preview', attachments: [], references: [],
      })
      const cache = createViewedImageCache(db, root, 'sqlite')
      const save = (text: string) => cache(identity, { bytes: Buffer.from(text), width: 2, height: 3, mime: 'image/jpeg' }, new AbortController().signal)
      const store = createDesktopChatAttachmentStore(db)
      const first = await save('first'), second = await save('second')
      const dir = join(root, '.chat_attachments')
      // 仅扩展合成账面大小，避免在测试机写入数百 MB。
      await sql`UPDATE chat_attachments SET size=268435456,attached_at=datetime('now','-1 day')`.execute(db)
      await store.download(ownerId, first)
      const third = await save('third')
      await expect(readFile(join(dir, second))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(await readFile(join(dir, first), 'utf8')).toBe('first')
      await sql`UPDATE chat_attachments SET created_at=datetime('now','-31 days') WHERE attach_id=${first}`.execute(db)
      await expect(store.download(ownerId, first)).rejects.toMatchObject({ code: 'not_found' })
      const ordinary = 'c'.repeat(32)
      await store.stage(ownerId, { attachId: ordinary, name: '附件', ext: 'jpg', mime: 'image/jpeg', size: 6, voice: false })
      await writeFile(join(dir, ordinary), 'upload')
      await sql`UPDATE chat_attachments SET created_at=datetime('now','-40 days') WHERE attach_id=${ordinary}`.execute(db)
      await sql`DELETE FROM chat_attachments WHERE attach_id=${third}`.execute(db)
      await sweepViewedImages(db, root, 'sqlite')
      await expect(readFile(join(dir, first))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(await readFile(join(dir, third), 'utf8')).toBe('third')
      await utimes(join(dir, '.view-media-' + third), 1, 1)
      await sweepViewedImages(db, root, 'sqlite')
      await expect(readFile(join(dir, third))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(await readFile(join(dir, ordinary), 'utf8')).toBe('upload')
      expect(await store.download(ownerId, ordinary, true)).toMatchObject({ size: 6 })
    } finally { await runtime.close() }
  } finally { await rm(root, { recursive: true, force: true }) }
})
