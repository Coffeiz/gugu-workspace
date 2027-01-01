import type { DatabaseSync } from 'node:sqlite'
import type { ExternalInteraction } from '../shared/ui.js'
import { remotePrompt } from './drivers/questions.js'

// 与投递账本共用连接和事务。跨会话编号只在原来源和原目标内可查。
const lifetime = 86_400_000
type Outcome = 'submitted' | 'confirmed' | 'unknown' | 'expired'
export class QuestionLedger {
  constructor(private db: DatabaseSync, private owner: string) {}

  restart() {
    this.prune()
    // 新连接无法证明旧 RPC 的结果。只保留尚未认领的问题供原生线程核对。
    const pending = this.db.prepare(`SELECT DISTINCT q.delivery FROM external_questions q
      JOIN external_deliveries d ON d.id=q.delivery JOIN external_sessions s ON s.id=d.session
      WHERE s.owner=? AND q.outcome='submitted' AND d.state IN ('running','waiting','recorded','stopping')`).all(this.owner)
    for (const row of pending) this.finish(String(row.delivery))
  }

  private prune() {
    const now = Date.now()
    for (const [table, key] of [['external_questions', 'delivery'], ['external_question_refs', 'session']] as const) {
      const ids = key === 'delivery' ? 'SELECT d.id FROM external_deliveries d JOIN external_sessions s ON s.id=d.session' : 'SELECT s.id FROM external_sessions s'
      this.db.prepare(`DELETE FROM ${table} WHERE expires<=? AND ${key} IN (${ids} WHERE s.owner=?)`).run(now, this.owner)
    }
  }

  remember(card: ExternalInteraction, binding: string) {
    if (!card.dynamicQuestion || card.kind !== 'question' || card.risk || card.questions?.length !== 1 ||
        remotePrompt(card).restricted || JSON.stringify(card).length > 16000) return
    this.prune()
    this.db.prepare(`INSERT INTO external_questions(request,delivery,binding,card,outcome,expires)
      SELECT ?,d.id,?,?,'pending',? FROM external_deliveries d JOIN external_sessions s ON s.id=d.session
      WHERE s.owner=? AND s.driver='codex' AND s.latest=d.id AND d.id=?`)
      .run(card.requestId, binding, JSON.stringify(card), Date.now()+lifetime, this.owner, card.deliveryId)
  }

  pending(session: string, binding: string): ExternalInteraction | undefined {
    const row = this.db.prepare(`SELECT q.card FROM external_questions q JOIN external_deliveries d ON d.id=q.delivery
      JOIN external_sessions s ON s.id=d.session WHERE s.owner=? AND s.id=? AND q.binding=? AND q.expires>?
      AND q.outcome='pending' AND d.state IN ('completed','recovered') ORDER BY q.rowid LIMIT 1`)
      .get(this.owner, session, binding, Date.now())
    if (typeof row?.card !== 'string') return
    const card: ExternalInteraction = JSON.parse(row.card)
    if (card.kind === 'question' && card.dynamicQuestion && !remotePrompt(card).restricted)
      return { ...card, continuation: true }
  }

  expose(session: string, source: number, ref: string, request: string) {
    if (this.db.prepare(`SELECT 1 FROM external_question_refs r JOIN external_sessions s ON s.id=r.session
      WHERE s.owner=? AND r.ref=? AND r.session=? AND r.source=? AND r.expires>?`)
      .get(this.owner,ref,session,source,Date.now())) return
    this.prune()
    this.db.prepare(`INSERT OR IGNORE INTO external_question_refs(ref,session,source,request,outcome,expires)
      SELECT ?,id,?,?,'pending',? FROM external_sessions WHERE id=? AND owner=?`)
      .run(ref, source, request, Date.now()+lifetime, session, this.owner)
  }

  previous(session: string, source: number, ref: string) {
    const row = this.db.prepare(`SELECT r.outcome,d.state FROM external_question_refs r JOIN external_sessions s ON s.id=r.session
      LEFT JOIN external_deliveries d ON d.session=s.id AND d.client=r.request
      WHERE s.owner=? AND s.id=? AND r.source=? AND r.ref=? AND r.expires>?`).get(this.owner,session,source,ref,Date.now())
    if (!row) return 'not_found'
    if (row.state === 'unknown' || row.state === 'recovered' || row.state === 'acknowledged' || row.outcome === 'unknown') return 'unknown'
    if (row.state || row.outcome === 'submitted' || row.outcome === 'confirmed') return 'already_submitted'
    return 'expired'
  }

  settle(session: string, request: string, outcome: Outcome) {
    this.db.prepare(`UPDATE external_question_refs SET outcome=? WHERE request=? AND session=?
      AND session IN (SELECT id FROM external_sessions WHERE owner=?)`).run(outcome, request, session, this.owner)
    this.db.prepare(`UPDATE external_questions SET card=NULL,outcome=? WHERE request=? AND delivery IN
      (SELECT d.id FROM external_deliveries d JOIN external_sessions s ON s.id=d.session WHERE s.id=? AND s.owner=?)`)
      .run(outcome, request, session, this.owner)
  }

  // 已写入 RPC 但原轮结束仍无原生工具成功记录，不能认作已送达。
  finish(delivery: string) {
    const requests = this.db.prepare(`SELECT d.session,q.request FROM external_questions q
      JOIN external_deliveries d ON d.id=q.delivery JOIN external_sessions s ON s.id=d.session
      WHERE s.owner=? AND q.delivery=? AND q.outcome='submitted'`).all(this.owner,delivery)
    for (const row of requests) this.settle(String(row.session), String(row.request), 'unknown')
  }

  delivery(session: string, delivery: string) {
    const row = this.db.prepare(`SELECT q.outcome FROM external_questions q JOIN external_deliveries d ON d.id=q.delivery
      JOIN external_sessions s ON s.id=d.session WHERE s.owner=? AND s.id=? AND q.delivery=? AND q.expires>?
      ORDER BY q.rowid DESC LIMIT 1`).get(this.owner, session, delivery, Date.now())
    const state = row?.outcome
    if (!state) {
      const response = this.db.prepare(`SELECT d.state,d.run FROM external_deliveries d JOIN external_sessions s ON s.id=d.session
        WHERE s.owner=? AND d.session=? AND json_valid(d.source) AND json_extract(d.source,'$.question_reply')=1
          AND (d.id=? OR json_extract(d.source,'$.joined_run')=?) ORDER BY d.rowid DESC LIMIT 1`)
        .get(this.owner,session,delivery,delivery)
      if (!response) return
      if (['unknown','failed','recovered','acknowledged','cancelled'].includes(String(response.state))) return 'unknown'
      return response.run || response.state === 'completed' ? 'confirmed' : 'submitted'
    }
    if (state === 'submitted' || state === 'confirmed' || state === 'unknown') return state
  }
}
