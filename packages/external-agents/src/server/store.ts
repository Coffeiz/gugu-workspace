import { QuestionLedger } from './question-ledger.js'
import type { ExternalInteraction } from '../shared/ui.js'
import { publicRunFailure, type RunFailure } from '@gugu/model-gateway/run-failure'
import { SessionQueue, type QueuedSend } from './queue.js'
import type { QueueChange, QueuedAttachmentMeta } from '../shared/ui.js'
import type { MediaContent } from '../shared/ir.js'

// 已核对只解除会话阻塞，不能据此推断任务执行成功。
export function executionStatus<T>(state: T) {
  return state === 'recovered' || state === 'acknowledged' ? 'unknown' as const : state
}

const MEDIA_EXT_BY_MIME: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/webm': 'webm',
}

function buildQueuedAttachmentItems(files: readonly MediaContent[], references: readonly string[]): QueuedAttachmentMeta[] {
  const items: QueuedAttachmentMeta[] = files.map((file, index) => {
    const ext = MEDIA_EXT_BY_MIME[file.mimeType.toLowerCase()] ?? file.mimeType.split('/')[1]?.replace(/[^a-z0-9]+/giu, '')
    const base = file.type === 'image' ? `image-${index + 1}` : `audio-${index + 1}`
    return {
      name: ext ? `${base}.${ext}` : base,
      kind: file.type,
      mimeType: file.mimeType,
      mediaIndex: index,
    }
  })
  for (let i = 0; i < references.length; i++) {
    const reference = references[i]!
    const label = reference.split(/[\\/]/u).pop()?.trim() || `file-${i + 1}`
    items.push({ name: label.slice(0, 120), kind: 'file', reference })
  }
  return items
}
import { dirname, join } from 'node:path'
import { realpathSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ApprovalMode } from '../shared/ir.js'
import { isExternalRunActive, nativeProviders, normalizeApprovalMode, type ExternalDeliveryState, type NativeDriver } from '../shared/ui.js'

export interface WorkspaceChange {
  before: Binding
  directory: string
  target: { path: string; identity: string }
  receipt?: { request: string; value: string }
}

export interface Binding {
  id: string
  driver: NativeDriver
  approval: ApprovalMode
  instance: string
  native: string
  directory: string
  workspace: string
  identity: string
  title: string
  unnamed?: boolean
  updated: string
  model: string | null
  intent: string | null
  number: number
  mcpGeneration: string | null
  revision: number
  effort: string | null
  latest: string | null
  failure_code?: string | null
  state: ExternalDeliveryState
  run: string | null
  queuedCount?: number
  deliveryGeneration?: string | null
}
// 未投递的本地草稿不持有原生会话或写锁，标记不能作为原生 ID 发给客户端。
export const draftSession = (b: Binding) => b.native === 'draft:' + b.id
export const blocked = (state: ExternalDeliveryState) => isExternalRunActive(state) || state === 'unknown'
const active = "('recorded','running','waiting','stopping')"
const select =
  "SELECT s.*,(SELECT count(*) FROM external_queue q WHERE q.session=s.id) AS queuedCount,p.approval AS approval,p.number,p.intent,m.generation AS mcpGeneration,p.revision,e.effort,coalesce(d.state,'idle') state,d.failure_code,d.run,d.generation AS deliveryGeneration FROM external_sessions s JOIN external_preferences p ON p.session=s.id LEFT JOIN external_mcp m ON m.owner=s.owner AND m.driver=s.driver LEFT JOIN external_efforts e ON e.session=s.id AND e.model=s.model LEFT JOIN external_deliveries d ON d.id=s.latest WHERE s.owner=?"

// 空标题表示尚未命名。展示名只在读取时生成，用户手动输入相同文字也能保留。
function displayBinding(row: Binding) {
  row.approval = normalizeApprovalMode(row.driver, row.approval)
  if (row.title) return row
  row.unnamed = true
  row.title = nativeProviders[row.driver].name + ' · ' + (row.workspace.split(/[\\/]/).pop() || '新会话')
  return row
}

export function deliveryFailure(code?: string | null) {
  return code === '11134' ? publicRunFailure({ code: 'provider_unavailable', provider_code: code }) : publicRunFailure({ code })
}

export type WaitRef = { target: string; run_id?: string; delivery_id?: string }
export type ExternalWait = {
  id: string
  session: string
  delivery: string
  deadline: number
  binding: string
  targets: WaitRef[]
  mode: 'any' | 'all'
  onInteraction: 'continue' | 'return'
}
export function waitBinding(b: Binding) {
  return JSON.stringify([b.instance,b.native,b.directory,b.identity,b.approval,b.revision,b.mcpGeneration])
}

export class Registry {
  readonly questions: QuestionLedger
  private readonly queue: SessionQueue
  readonly generation = randomUUID()
  constructor(
    private db: DatabaseSync,
    private owner: string,
  ) {
    this.queue = new SessionQueue(db)
    this.questions = new QuestionLedger(db, owner)
    this.db
      .prepare(
        'INSERT OR IGNORE INTO external_preferences(session) SELECT id FROM external_sessions WHERE owner=? AND NOT EXISTS(SELECT 1 FROM external_preferences p WHERE p.session=external_sessions.id)',
      )
      .run(owner)
    this.revoke()
  }
  clientRoot(kind: 'codex' | 'discovery' | 'acp' | 'transfers') {
    const db = this.db.location()
    return db ? join(dirname(realpathSync(db)), kind, createHash('sha256').update(this.owner).digest('hex')) : undefined
  }
  private transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  private revoke() {
    this.transaction(() => {
      this.questions.restart()
      const scope = 'session IN (SELECT id FROM external_sessions WHERE owner=?)'
      this.db.prepare(`UPDATE external_queue SET paused=1 WHERE ${scope}`).run(this.owner)
      // 原生 ID 绑定之前不会发送提示词。中断的草稿可以继续编辑，不需要核对不存在的原生轮次。
      this.db.prepare(`UPDATE external_deliveries SET state='failed' WHERE state='recorded'
        AND session IN (SELECT id FROM external_sessions WHERE owner=? AND native=('draft:' || id))`).run(this.owner)
      this.db
        .prepare(`UPDATE external_deliveries SET state='unknown' WHERE state IN ${active} AND ${scope}`)
        .run(this.owner)
      this.db
        .prepare(
          `UPDATE external_interactions SET consumed=1 WHERE consumed=0 AND delivery IN (SELECT id FROM external_deliveries WHERE ${scope})`,
        )
        .run(this.owner)
    })
  }
  moveInstance(b: Binding, instance: string) {
    this.db.prepare('UPDATE external_sessions SET instance=? WHERE owner=? AND id=? AND driver=? AND native=? AND instance=?')
      .run(instance, this.owner, b.id, b.driver, b.native, b.instance)
  }
  moveInstances(driver: NativeDriver, from: readonly string[], instance: string) {
    if (!from.length) return 0
    const placeholders = from.map(() => '?').join(',')
    const result = this.db.prepare(
      `UPDATE external_sessions SET instance=? WHERE owner=? AND driver=? AND instance IN (${placeholders})`,
    ).run(instance, this.owner, driver, ...from)
    return Number(result.changes)
  }
  hasInstance(driver: NativeDriver, instance: string) {
    return !!this.db.prepare('SELECT 1 FROM external_sessions WHERE owner=? AND driver=? AND instance=? LIMIT 1')
      .get(this.owner, driver, instance)
  }
  // 旧版工作区身份包含设备号，只用于核对同一目录的旧实例，不能用于生成新身份。
  legacyWorkspaceDevices() {
    const rows = this.db.prepare('SELECT DISTINCT identity FROM external_sessions WHERE owner=?')
      .all(this.owner) as { identity: string }[]
    return [...new Set(rows.flatMap(({ identity }) => {
      const match = /^(\d+)\.(\d+)$/.exec(identity)
      return match ? [match[1]!] : []
    }))]
  }
  list() {
    return (this.db.prepare(select + ' ORDER BY s.updated DESC').all(this.owner) as unknown as Binding[]).map(displayBinding)
  }
  has(id: string) {
    return !!this.db.prepare('SELECT 1 FROM external_sessions WHERE owner=? AND id=?').get(this.owner, id)
  }
  hasCompletedDelivery(id: string) {
    return !!this.db.prepare(`
      SELECT 1 FROM external_deliveries d JOIN external_sessions s ON s.id=d.session
      WHERE s.owner=? AND s.id=? AND d.state='completed' LIMIT 1
    `).get(this.owner, id)
  }
  get(id: string) {
    const row = this.db.prepare(select + ' AND s.id=?').get(this.owner, id)
    if (!row) throw new Error()
    return displayBinding(row as unknown as Binding)
  }
  create(
    b: Pick<Binding, 'driver' | 'instance' | 'native' | 'directory' | 'workspace' | 'identity' | 'title'>,
    id: string = randomUUID(),
    initial?: { model?: string; effort?: string; creationIntent: string },
    approval: ApprovalMode = 'confirm',
  ) {
    return this.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO external_sessions(id,owner,driver,instance,native,directory,workspace,identity,title,updated) VALUES (?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          id,
          this.owner,
          b.driver,
          b.instance,
          b.native,
          b.directory,
          b.workspace,
          b.identity,
          b.title,
          new Date().toISOString(),
        )
      this.db.prepare('INSERT INTO external_preferences(session,approval) VALUES (?,?)').run(id, approval)
      if (initial?.model) {
        this.db.prepare('UPDATE external_sessions SET model=? WHERE id=? AND owner=?').run(initial.model, id, this.owner)
        if (initial.effort) this.db.prepare('INSERT INTO external_efforts(session,model,effort) VALUES(?,?,?)')
          .run(id, initial.model, initial.effort)
      }
      if (initial) this.db.prepare('INSERT INTO external_config_receipts(session,request,receipt) VALUES(?,?,?)')
        .run(id, 'create', initial.creationIntent)
      return this.get(id)
    })
  }
  bindNative(b: Binding, native: string) {
    if (!draftSession(b) || !native || native.startsWith('draft:')) throw new Error()
    const changed = this.db.prepare(`UPDATE external_sessions SET native=?
      WHERE id=? AND owner=? AND native=? AND latest=? AND instance=? AND workspace=?`)
      .run(native, b.id, this.owner, b.native, b.latest, b.instance, b.workspace)
    if (changed.changes !== 1) throw new Error('会话已变化')
    return this.get(b.id)
  }
  rebindEmptyNative(b: Binding, native: string) {
    if (b.driver !== 'minimax' || !native || native.startsWith('draft:') || this.hasCompletedDelivery(b.id)) throw new Error()
    const changed = this.db.prepare(`UPDATE external_sessions SET native=?
      WHERE id=? AND owner=? AND native=? AND latest=? AND instance=? AND workspace=?`)
      .run(native, b.id, this.owner, b.native, b.latest, b.instance, b.workspace)
    if (changed.changes !== 1) throw new Error('会话已变化')
    return this.get(b.id)
  }
  applySessionApproval(b: Binding, mode: ApprovalMode, request: string, value: string) {
    this.transaction(() => {
      const current = this.get(b.id)
      if (current.latest !== b.latest || current.intent || current.instance !== b.instance ||
          current.identity !== b.identity || current.approval !== b.approval) throw new Error()
      this.setApproval(b.id, mode, b.revision)
      this.db.prepare('INSERT INTO external_config_receipts(session,request,receipt) VALUES(?,?,?)')
        .run(b.id, request, value)
    })
  }
  trackingState(id: string, delivery: string, source: number) {
    this.get(id)
    const row = this.db.prepare(`SELECT d.state,d.source,(SELECT i.id FROM external_interactions i
      WHERE i.delivery=d.id AND i.generation=? AND i.consumed=0 AND i.expires>? LIMIT 1) AS prompt
      FROM external_deliveries d WHERE d.session=? AND d.id=?`).get(this.generation,Date.now(),id,delivery)
    if (!row || typeof row.source !== 'string') return 'unknown'
    const origin = JSON.parse(row.source).origin
    if (origin?.driverId !== 'gugu' || origin.sessionNumber !== source) return 'unknown'
    if (row.state === 'waiting' && row.prompt) return 'interaction:' + createHash('sha256').update(String(row.prompt)).digest('hex')
    return executionStatus(row.state)
  }
  pendingRequest(delivery: string, request: string) {
    return !!this.db.prepare(`SELECT 1 FROM external_interactions i JOIN external_deliveries d ON i.delivery=d.id
      JOIN external_sessions s ON s.id=d.session WHERE i.id=? AND i.delivery=? AND i.generation=?
      AND i.consumed=0 AND i.expires>? AND s.owner=? AND s.latest=d.id`)
      .get(request, delivery, this.generation, Date.now(), this.owner)
  }
  setApproval(id: string, mode: ApprovalMode, revision: number) {
    // 弹窗等待期间可能已切换工作区，旧确认不能授权新目录。
    const result = this.db.prepare(`UPDATE external_preferences SET approval=?, revision=revision+1
      WHERE session=? AND revision=? AND session IN (SELECT id FROM external_sessions WHERE owner=?)`)
      .run(mode, id, revision, this.owner)
    if (result.changes !== 1) throw new Error('会话不可用')
  }
  resetApprovals(driver?: NativeDriver, instance?: string) {
    this.db.prepare(`UPDATE external_preferences SET approval='confirm', revision=revision+1
      WHERE approval<>'confirm' AND session IN (SELECT id FROM external_sessions
        WHERE owner=? AND (? IS NULL OR driver=?) AND (? IS NULL OR instance<>?))`)
      .run(this.owner, driver ?? null, driver ?? null, instance ?? null, instance ?? null)
  }
  mcpEnabled(driver: NativeDriver) {
    return !!this.db.prepare('SELECT 1 FROM external_mcp WHERE owner=? AND driver=?').get(this.owner, driver)
  }
  setMcp(driver: NativeDriver, enabled: boolean) {
    // 每次重新授权都使用新标识，避免撤销前的连接恢复权限。
    if (enabled) {
      this.db.prepare('INSERT INTO external_mcp(owner,driver,generation) VALUES (?,?,?) ON CONFLICT DO NOTHING')
        .run(this.owner, driver, randomUUID())
    } else {
      this.db.prepare('DELETE FROM external_mcp WHERE owner=? AND driver=?').run(this.owner, driver)
    }
  }
  preference(id: string, model: string) {
    this.get(id)
    return this.db.prepare('SELECT effort FROM external_efforts WHERE session=? AND model=?').get(id, model)
      ?.effort as string | undefined
  }
  configReceipt(id: string, request: string) {
    this.get(id)
    return this.db
      .prepare('SELECT receipt FROM external_config_receipts WHERE session=? AND request=?')
      .get(id, request)?.receipt as string | undefined
  }
  beginConfig(b: Binding, request: string) {
    const current = this.get(b.id)
    if (blocked(current.state) || current.intent || current.revision !== b.revision) throw new Error()
    this.db.prepare('UPDATE external_preferences SET intent=? WHERE session=?').run(request, b.id)
  }
  private finishConfigRow(id: string, request: string, value: string) {
    if (this.get(id).intent !== request) throw new Error()
    this.db.prepare('UPDATE external_preferences SET intent=NULL WHERE session=?').run(id)
    this.db
      .prepare('INSERT INTO external_config_receipts(session,request,receipt) VALUES(?,?,?)')
      .run(id, request, value)
  }
  selectModel(
    id: string,
    model: string,
    effort?: string,
    receipt?: { request: string; value: string; revision: number },
    activeDelivery?: string,
  ) {
    this.transaction(() => {
      const b = this.get(id)
      if (
        b.state === 'unknown' ||
        (blocked(b.state) && (receipt || !activeDelivery || activeDelivery !== b.latest)) ||
        (b.intent && b.intent !== receipt?.request) ||
        (receipt && receipt.revision !== b.revision)
      )
        throw new Error()
      if (b.model !== model || (b.effort ?? undefined) !== effort) {
        this.db
          .prepare('UPDATE external_sessions SET model=? WHERE id=? AND owner=?')
          .run(model, id, this.owner)
        this.db.prepare('UPDATE external_preferences SET revision=revision+1 WHERE session=?').run(id)
        if (effort)
          this.db
            .prepare('INSERT OR REPLACE INTO external_efforts(session,model,effort) VALUES(?,?,?)')
            .run(id, model, effort)
        else this.db.prepare('DELETE FROM external_efforts WHERE session=? AND model=?').run(id, model)
      }
      if (receipt) {
        if (b.intent) this.finishConfigRow(id, receipt.request, receipt.value)
        else
          this.db
            .prepare('INSERT INTO external_config_receipts(session,request,receipt) VALUES(?,?,?)')
            .run(id, receipt.request, receipt.value)
      }
    })
  }
  receipt(id: string, client: string) {
    this.get(id)
    const row = this.db.prepare(`SELECT rowid message_id,id delivery_id,state,
      CASE WHEN json_valid(source) THEN json_extract(source,'$.intent') END intent,
      CASE WHEN json_valid(source) THEN json_extract(source,'$.joined_run') END joined_run
      FROM external_deliveries WHERE session=? AND client=?`).get(id, client) as
      { message_id: number; delivery_id: string; state: ExternalDeliveryState; intent: string | null; joined_run: string | null } | undefined
    return row && { ...row, run_id: row.joined_run ?? row.delivery_id }
  }
  // 追加收据在 RPC 前持久化。结果尚未确定时同样不能自动停止原运行。
  hasJoinedInput(id: string, run: string) {
    this.get(id)
    return !!this.db.prepare(`SELECT 1 FROM external_deliveries WHERE session=?
      AND CASE WHEN json_valid(source) THEN json_extract(source,'$.joined_run') END=? LIMIT 1`).get(id, run)
  }
  joinedDelivery(id: string, delivery: string) {
    this.get(id)
    const row = this.db.prepare(`SELECT state, CASE WHEN json_valid(source) THEN json_extract(source,'$.joined_run') END run_id
      FROM external_deliveries WHERE session=? AND id=?`).get(id, delivery)
    return row?.run_id && typeof row.run_id === 'string' ? { state: row.state as ExternalDeliveryState, run_id: row.run_id } : null
  }
  deliverySources(id: string) {
    return this.db.prepare(`SELECT d.source FROM external_deliveries d JOIN external_sessions s ON s.id=d.session
      WHERE s.owner=? AND s.id=? AND d.source IS NOT NULL`).all(this.owner, id)
  }
  deliveryTimings(id: string) {
    return this.db.prepare(`SELECT d.digest, d.source, d.started_at AS startedAt, d.completed_at AS completedAt
      FROM external_deliveries d JOIN external_sessions s ON s.id=d.session
      WHERE s.owner=? AND s.id=? AND (d.started_at IS NOT NULL OR d.completed_at IS NOT NULL)
      ORDER BY d.rowid ASC`).all(this.owner, id) as Array<{
      digest: string
      source: string | null
      startedAt: string | null
      completedAt: string | null
    }>
  }
  canRegisterWait(b: Binding) {
    if (!b.latest || !b.mcpGeneration) return false
    return !!this.db.prepare(`SELECT 1 FROM external_deliveries d WHERE session=? AND id=?
      AND NOT EXISTS (SELECT 1 FROM external_waits w WHERE w.delivery=d.id)
      AND (source IS NULL OR NOT json_valid(source) OR json_extract(source,'$.background_wait') IS NULL)`)
      .get(b.id, b.latest)
  }
  registerWait(entry: ExternalWait) {
    return this.transaction(() => {
      const source = this.get(entry.session)
      if (this.db.prepare('SELECT 1 FROM external_waits WHERE session=? AND delivery=?').get(entry.session,entry.delivery))
        return 'budget_exhausted'
      if (source.latest !== entry.delivery || !this.canRegisterWait(source) || waitBinding(source) !== entry.binding)
        return 'unavailable'
      const waits = this.pendingWaits().filter(wait => wait.deadline > Date.now())
      if (waits.length >= 64) return 'budget_exhausted'
      const origins = new Map(this.list().map(binding => [binding.id, 'session:' + (binding.number + 2147483647)]))
      const actor = origins.get(source.id)
      const pending = entry.targets.map(target => target.target)
      const seen = new Set<string>()
      while (pending.length) {
        const target = pending.pop()!
        if (target === actor) return 'cycle'
        if (seen.has(target)) continue
        seen.add(target)
        for (const waiter of waits) if (origins.get(waiter.session) === target)
          pending.push(...waiter.targets.map(ref => ref.target))
      }
      const saved = this.db.prepare(`INSERT INTO external_waits(session,delivery,id,payload,deadline)
        VALUES(?,?,?,?,?) ON CONFLICT(delivery) DO NOTHING`)
        .run(entry.session, entry.delivery, entry.id, JSON.stringify(entry), entry.deadline)
      return saved.changes ? 'registered' : 'budget_exhausted'
    })
  }
  pendingWaits() {
    return this.db.prepare(`SELECT w.payload FROM external_waits w JOIN external_sessions s ON s.id=w.session
      WHERE s.owner=? AND w.consumed=0 ORDER BY w.deadline`).all(this.owner)
      .map(row => JSON.parse(String(row.payload)) as ExternalWait)
  }
  consumeWait(entry: ExternalWait) {
    return this.db.prepare(`UPDATE external_waits SET consumed=1 WHERE session=? AND id=? AND consumed=0
      AND EXISTS(SELECT 1 FROM external_sessions s WHERE s.id=external_waits.session AND s.owner=?)`)
      .run(entry.session, entry.id, this.owner).changes === 1
  }
  waitDeliveryState(entry: ExternalWait) {
    return this.deliveryState(entry.session,entry.delivery)
  }
  deliveryError(session: string, delivery: string) {
    this.get(session)
    const code = this.db.prepare("SELECT failure_code FROM external_deliveries WHERE session=? AND id=? AND state='failed'")
      .get(session, delivery)?.failure_code
    return typeof code === 'string' ? deliveryFailure(code) : undefined
  }
  deliveryState(session:string,delivery:string) {
    this.get(session)
    return this.db.prepare('SELECT state FROM external_deliveries WHERE session=? AND id=?')
      .get(session, delivery)?.state as ExternalDeliveryState | undefined
  }
  hasQueued(id: string) {
    this.get(id)
    return !!this.db.prepare('SELECT 1 FROM external_queue WHERE session=? LIMIT 1').get(id)
  }
  pending(id: string) { return this.queue.summary(this.get(id)) }
  queueMedia(id: string, key: number, version: number, index: number) {
    return this.queue.readMedia(this.get(id), key, version, index)
  }
  takeQueue(id: string, key: number, version: number) {
    return this.transaction(() => this.queue.take(this.get(id), key, version))
  }
  next(id: string, steer?: Extract<QueueChange, { kind: 'steer' }>) { return this.queue.peek(this.get(id), steer) }
  pause(id: string) { this.queue.pause(this.get(id)) }
  enqueue(id: string, client: string, text: string, files: MediaContent[], references: string[]) {
    this.transaction(() => {
      const b = this.get(id)
      if (b.state === 'unknown' || b.intent) throw new Error()
      const attachmentItems = buildQueuedAttachmentItems(files, references)
      this.queue.add(b, client, { text, references, attachments: files.length + references.length, attachmentItems }, files,
        ['failed','cancelled','recovered','stopping'].includes(b.state))
    })
  }
  changeQueue(id: string, change: Exclude<QueueChange, {kind:'steer'}>) {
    this.transaction(() => this.queue.change(this.get(id), change))
  }
  claimSteer(id: string, delivery: string, item: QueuedSend | string, digest: string, source?: string) {
    const clientId = typeof item === 'string' ? item : item.clientId
    this.transaction(() => {
      const b = this.get(id)
      if (b.driver !== 'codex' || b.state !== 'running' || b.latest !== delivery) throw new Error()
      if (typeof item !== 'string') this.queue.claim(b, item, true)
      // 发出 RPC 前留下去重回执。失联时不能把可能已追加的消息再次作为下一轮发送。
      const now = new Date().toISOString()
      this.db.prepare(`INSERT INTO external_deliveries(id,session,client,digest,generation,source,state,started_at)
        VALUES (?,?,?,?,?,?,'unknown',?)`).run(randomUUID(), id, clientId, digest, this.generation,
        JSON.stringify({ ...(source ? JSON.parse(source) : {}), ...(typeof item === 'string' && { question_reply:true }), joined_run: delivery }), now)
    })
  }
  settleSteer(id: string, item: QueuedSend | string, result: 'accepted' | 'rejected' | 'unknown') {
    const clientId = typeof item === 'string' ? item : item.clientId
    this.transaction(() => {
      const b = this.get(id)
      if (result === 'accepted') {
        this.db.prepare("UPDATE external_deliveries SET state='completed', completed_at=coalesce(completed_at, ?) WHERE session=? AND client=? AND generation=?")
          .run(new Date().toISOString(), id, clientId, this.generation)
      } else if (result === 'rejected') {
        this.db.prepare('DELETE FROM external_deliveries WHERE session=? AND client=? AND generation=?')
          .run(id, clientId, this.generation)
        if (typeof item === 'string') return
        const { text, references, attachments } = item
        const attachmentItems = item.attachmentItems ?? buildQueuedAttachmentItems(item.files, references)
        this.queue.add(b, clientId, { text, references, attachments, attachmentItems }, item.files, true)
        this.queue.pause(b)
      } else if (typeof item !== 'string') this.queue.pause(b)
    })
  }
  record(id: string, client: string, digest: string, source?: string, queued?: QueuedSend, wait?: ExternalWait, inboxId?: string, continuation = false) {
    return this.transaction(() => {
      const b = this.get(id)
      const old = this.db
        .prepare('SELECT digest FROM external_deliveries WHERE session=? AND client=?')
        .get(id, client)
      if (old) {
        if (old.digest !== digest) throw new Error()
        return null
      }
      if (blocked(b.state) || b.intent) throw new Error()
      if (wait && (wait.session !== id || waitBinding(b) !== wait.binding || !this.consumeWait(wait))) return null
      if (continuation) {
        if (this.questions.pending(id, waitBinding(b))?.requestId !== client) throw new Error()
        this.questions.settle(id, client, 'submitted')
      }
      this.queue.claim(b, queued)
      // 只有宿主携带来源的收件箱派单才沿用预分配 ID，界面请求不能指定运行身份。
      const delivery = inboxId ?? randomUUID()
      const now = new Date().toISOString()
      this.db
        .prepare(
          "INSERT INTO external_deliveries(id,session,client,digest,generation,source,state,started_at) VALUES (?,?,?,?,?,?,'recorded',?)",
        )
        .run(delivery, id, client, digest, this.generation, source ?? null, now)
      this.db
        .prepare('UPDATE external_sessions SET latest=?,updated=? WHERE id=? AND owner=?')
        .run(delivery, now, id, this.owner)
      return delivery
    })
  }
  advance(id: string, state: ExternalDeliveryState, seq: number, run?: string, request?: string, workspace?: WorkspaceChange, title?: string, failure?: RunFailure, card?: ExternalInteraction) {
    this.transaction(() => {
      const completedAt = state === 'completed' ? new Date().toISOString() : null
      const updated = this.db
        .prepare(
          `UPDATE external_deliveries SET state=?,seq=?,failure_code=?,run=coalesce(?,run),completed_at=coalesce(completed_at,?) WHERE id=? AND generation=? AND seq<? AND state IN ${active}`,
        )
        .run(state, seq, state === 'failed' ? failure?.provider_code ?? failure?.code ?? null : null, run ?? null, completedAt, id, this.generation, seq)
      if (!updated.changes) throw new Error()
      if (['failed','unknown'].includes(state) || workspace)
        this.db.prepare('UPDATE external_queue SET paused=1 WHERE session IN (SELECT id FROM external_sessions WHERE owner=? AND latest=?)')
          .run(this.owner, id)
      if (state === 'completed' && title) {
        this.db.prepare(`UPDATE external_sessions SET title=? WHERE owner=? AND latest=? AND title=''
          AND NOT EXISTS (SELECT 1 FROM external_deliveries d
            WHERE d.session=external_sessions.id AND d.state='completed' AND d.id<>?)`)
          .run(title, this.owner, id, id)
      }
      if (!isExternalRunActive(state)) this.questions.finish(id)
      if (workspace && workspace.before.latest === id) this.commitWorkspace(workspace)
      if (request)
        this.db
          .prepare('INSERT INTO external_interactions(id,delivery,generation,expires) VALUES (?,?,?,?)')
          .run(request, id, this.generation, Date.now() + 120000)
      if (card?.dynamicQuestion && request === card.requestId && id === card.deliveryId) {
        const row = this.db.prepare('SELECT session FROM external_deliveries WHERE id=?').get(id)
        if (typeof row?.session !== 'string') throw new Error()
        this.questions.remember(card, waitBinding(this.get(row.session)))
      }
      if (state !== 'waiting')
        this.db.prepare('UPDATE external_interactions SET consumed=1 WHERE delivery=? AND consumed=0').run(id)
    })
  }
  consume(delivery: string, request: string) {
    this.transaction(() => {
      const row = this.db.prepare(`UPDATE external_interactions SET consumed=1
        WHERE id=? AND delivery=? AND generation=? AND consumed=0 AND expires>?
        AND delivery IN (SELECT latest FROM external_sessions WHERE owner=?)
        RETURNING (SELECT session FROM external_deliveries WHERE id=?) AS session`)
        .get(request, delivery, this.generation, Date.now(), this.owner, delivery)
      if (typeof row?.session !== 'string') throw new Error()
      // 先封存再写 RPC。进程在两步之间退出也不能把已认领的请求恢复为待答。
      this.questions.settle(row.session, request, 'unknown')
    })
  }
  resolve(b: Binding, state: string) {
    if (b.latest && ['completed', 'cancelled', 'failed'].includes(state))
      this.db
        .prepare(
          "UPDATE external_deliveries SET state=? WHERE id=? AND state='unknown' AND session IN (SELECT id FROM external_sessions WHERE owner=?)",
        )
        .run(state, b.latest, this.owner)
  }
  // 核对后仅解除该条投递的阻塞，不把未知结果写成执行成功。
  recover(id: string, delivery: string) {
    const result = this.db.prepare(`UPDATE external_deliveries SET state=?
      WHERE id=? AND session=? AND state='unknown' AND EXISTS (
        SELECT 1 FROM external_sessions WHERE owner=? AND id=? AND latest=?
      )`).run('recovered', delivery, id, this.owner, id, delivery)
    if (result.changes !== 1) throw new Error('待核对的投递已变化')
  }
  switchWorkspace(change: WorkspaceChange) {
    return this.transaction(() => this.commitWorkspace(change))
  }
  private commitWorkspace({ before, directory, target, receipt }: WorkspaceChange) {
    const current = this.get(before.id)
    if (blocked(current.state) || current.intent || current.latest !== before.latest ||
        current.revision !== before.revision || current.number !== before.number ||
        current.native !== before.native || current.instance !== before.instance) throw new Error()
    this.db.prepare(
      'UPDATE external_sessions SET directory=?,workspace=?,identity=?,updated=? WHERE id=? AND owner=?',
    ).run(directory, target.path, target.identity, new Date().toISOString(), before.id, this.owner)
    this.db.prepare("UPDATE external_preferences SET revision=revision+1, approval='confirm' WHERE session=?").run(before.id)
    if (receipt) this.db.prepare('INSERT INTO external_config_receipts(session,request,receipt) VALUES(?,?,?)')
      .run(before.id, receipt.request, receipt.value)
    return this.get(before.id)
  }
  rename(id: string, title: string) {
    this.get(id)
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 200) throw new Error()
    this.db
      .prepare('UPDATE external_sessions SET title=? WHERE id=? AND owner=?')
      .run(title.trim(), id, this.owner)
  }
  removeDeletedSession(id: string, verifiedMissing = false) {
    this.transaction(() => {
      const current = this.get(id)
      if (blocked(current.state) && current.state !== 'unknown') throw new Error()
      if ((current.state === 'unknown' || current.intent) && !verifiedMissing) throw new Error()
      this.db.prepare('DELETE FROM external_sessions WHERE owner=? AND id=?').run(this.owner, id)
    })
  }
  close() {
    try {
      this.revoke()
    } finally {
      this.db.close()
    }
  }
}
