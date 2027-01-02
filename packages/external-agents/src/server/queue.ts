import { editTurnText, splitTurnContext } from '../shared/turn-context.js'
import type { DatabaseSync } from 'node:sqlite'
import type { MediaContent, QueueChange, QueuedAttachmentMeta, QueuedInput } from '../shared/ui.js'
import type { Binding } from './store.js'

type Body = { text: string; references: string[]; attachments: number; attachmentItems?: QueuedAttachmentMeta[] }
export type QueuedSend = Body & {
  key: number; version: number; clientId: string; files: MediaContent[]
}
type Row = { id: number; version: number; client: string; paused: number; context: string; body: string }
const context = (b: Binding) => JSON.stringify([b.driver, b.instance, b.directory, b.identity])

// 每次使用前由 Registry 按当前账号读取绑定。列表不读取附件正文。
export class SessionQueue {
  private readonly db: DatabaseSync
  constructor(db: DatabaseSync) { this.db = db }

  private rows(b: Binding) {
    return this.db.prepare('SELECT id,version,client,paused,context,body FROM external_queue WHERE session=? ORDER BY position')
      .all(b.id) as unknown as Row[]
  }
  summary(b: Binding) {
    const rows = this.rows(b)
    const queue: QueuedInput[] = rows.map(row => {
      const { text, attachments, attachmentItems } = JSON.parse(row.body) as Body
      return {
        clientId: row.client,
        key: row.id,
        version: row.version,
        text: splitTurnContext(text).text,
        attachments,
        ...(attachmentItems?.length ? { attachmentItems } : {}),
      }
    })
    return { queue, queuePaused: !!rows[0]?.paused }
  }
  readMedia(b: Binding, key: number, version: number, index: number): MediaContent | undefined {
    const row = this.db.prepare('SELECT version,media FROM external_queue WHERE session=? AND id=?')
      .get(b.id, key) as { version: number; media: string } | undefined
    if (!row || row.version !== version) return
    const files = JSON.parse(String(row.media)) as MediaContent[]
    return Number.isInteger(index) && index >= 0 && index < files.length ? files[index] : undefined
  }
  take(b: Binding, key: number, version: number): { text: string; files: MediaContent[]; references: string[] } | undefined {
    const rows = this.rows(b)
    const from = rows.findIndex(r => r.id === key)
    const row = rows[from]
    if (!row || row.version !== version) return
    const body = JSON.parse(row.body) as Body
    const mediaRow = this.db.prepare('SELECT media FROM external_queue WHERE id=?').get(row.id)
    const files = JSON.parse(String(mediaRow?.media ?? '[]')) as MediaContent[]
    this.release(b, row.id)
    this.db.prepare('DELETE FROM external_queue WHERE id=?').run(row.id)
    rows.splice(from, 1)
    const move = this.db.prepare('UPDATE external_queue SET position=? WHERE id=?')
    rows.forEach((r, i) => move.run(i, r.id))
    return { text: splitTurnContext(body.text).text, files, references: body.references ?? [] }
  }
  add(b: Binding, client: string, body: Body, media: MediaContent[], pause: boolean) {
    const rows = this.rows(b)
    const existing = rows.find(row => row.client === client)
    const data = JSON.stringify(body)
    const files = JSON.stringify(media)
    if (existing) {
      if (existing.body !== data || !this.db.prepare('SELECT 1 FROM external_queue WHERE id=? AND media=?').get(existing.id, files))
        throw new Error()
      return
    }
    if (this.db.prepare('SELECT 1 FROM external_deliveries WHERE session=? AND client=?').get(b.id, client)) return
    if (rows.length >= 50) throw new Error('待发送消息已达上限')
    this.db.prepare(`INSERT INTO external_queue(session,client,position,paused,context,body,media)
      VALUES (?,?,?,?,?,?,?)`).run(b.id, client, rows.length, rows[0]?.paused ?? Number(pause), context(b), data, files)
  }
  pause(b: Binding) {
    this.db.prepare('UPDATE external_queue SET paused=1 WHERE session=?').run(b.id)
  }
  change(b: Binding, change: Exclude<QueueChange, {kind:'steer'}>) {
    const rows = this.rows(b)
    if (change.kind === 'resume') {
      if (rows.some(row => row.context !== context(b))) throw new Error()
      this.db.prepare('UPDATE external_queue SET paused=0 WHERE session=?').run(b.id)
      return
    }
    const from = rows.findIndex(r => r.id === change.key)
    const row = rows[from]
    if (!row) throw new Error()
    // 编辑锁只作用于原队列。失败、停止、重启产生的暂停不能被晚到的保存或取消解除。
    if (change.kind === 'hold' || change.kind === 'release') {
      if (row.version !== change.version) throw new Error()
      if (change.kind === 'hold')
        this.db.prepare('UPDATE external_queue SET paused=? WHERE session=? AND paused=0').run(-row.id, b.id)
      else this.release(b, row.id)
      return
    }
    if (change.kind === 'move') {
      const to = rows.findIndex(r => r.id === change.target)
      if (to < 0 || JSON.stringify(rows.map(r => r.id)) !== JSON.stringify(change.expectedOrder)) throw new Error()
      rows.splice(from, 1)
      rows.splice(to, 0, row)
    } else {
      if (row.version !== change.version) throw new Error()
      if (change.kind === 'edit') {
        const body = JSON.parse(row.body) as Body
        if (typeof change.text !== 'string' || change.text.length > 64000 || (!change.text.trim() && body.attachments === body.references.length)) throw new Error()
        body.text = editTurnText(body.text, change.text)
        if (body.text.length > 64000) throw new Error()
        this.release(b, row.id)
        this.db.prepare('UPDATE external_queue SET body=?,version=version+1 WHERE id=?').run(JSON.stringify(body), row.id)
        return
      }
      if (change.kind !== 'remove') throw new Error()
      this.release(b, row.id)
      this.db.prepare('DELETE FROM external_queue WHERE id=?').run(row.id)
      rows.splice(from, 1)
    }
    const move = this.db.prepare('UPDATE external_queue SET position=? WHERE id=?')
    rows.forEach((r, i) => move.run(i, r.id))
  }
  private release(b: Binding, key: number) {
    this.db.prepare('UPDATE external_queue SET paused=0 WHERE session=? AND paused=?').run(b.id, -key)
  }
  peek(b: Binding, steer?: Extract<QueueChange,{kind:'steer'}>): QueuedSend | undefined {
    const rows = this.rows(b)
    const row = steer ? rows.find(r => r.id === steer.key && r.version === steer.version) : rows[0]
    if (!row || row.paused) return
    if (row.context !== context(b)) throw new Error()
    const media = this.db.prepare('SELECT media FROM external_queue WHERE id=?').get(row.id)
    return { ...JSON.parse(row.body) as Body, clientId: row.client, key: row.id, version: row.version,
      files: JSON.parse(String(media?.media)) as MediaContent[] }
  }
  // 必须和投递回执在同一事务提交，期间编辑、删除或调整队首都会使旧快照失效。
  claim(b: Binding, item?: QueuedSend, steer = false) {
    const rows = this.rows(b)
    if (!item && !rows.length) return
    const row = steer ? rows.find(r => r.id === item?.key) : rows[0]
    if (!item || !row || row.paused || row.id !== item.key || row.context !== context(b) ||
      row.version !== item.version || row.client !== item.clientId) throw new Error()
    this.change(b, { kind: 'remove', key: row.id, version: row.version })
  }
}
