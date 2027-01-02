import type { CanonicalRunContext, RunCheckpoint, RunIdentity } from '../../models.js'
import { isRunQuestionAnswer } from '../../context/history/canonical-history.js'
import type { CanonicalRunHistory } from '../persistence/history-projection.js'

/** 只生成可重建工作所需的引用。交互回答留在当前轮，不能进入记忆或替代用户原话。 */
export function reflectionAnchor(history: CanonicalRunHistory) {
  if (history.outcome !== 'success' || !history.text.trim()) return null
  const entries = history.context.prepared.area.entries
  if (entries.some(isRunQuestionAnswer)) return null
  return entries.findLast(entry => entry.source === 'user' && entry.persistencePolicy === 'already_persisted'
    && entry.persistedMessageId)?.persistedMessageId ?? null
}

export interface VerifiedUserAnchor {
  id: string
  content: string
}

/** 用事务内可信行提供原始文本，不能将模型可见的注入消息、引用或临时回答当成用户原话。 */
export function prepareReflectionTurn(identity: RunIdentity, history: CanonicalRunHistory,
  checkpoint: RunCheckpoint<CanonicalRunContext>, anchor?: VerifiedUserAnchor) {
  if (!anchor || anchor.id !== reflectionAnchor(history)) return null
  const { modelIdentity, accessScopeHash } = history.context
  return { identity, modelIdentity, accessScopeHash, userMessageId: anchor.id, userMessage: anchor.content,
    usedTools: checkpoint.replyState.anyToolCalled }
}
