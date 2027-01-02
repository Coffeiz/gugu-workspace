import { readAgentSessionContext, projectAgentSessionGoal } from '@gugu/core/host/worker-sessions'
import { claimDesktopChatAttachments } from '@gugu/core/host/worker-attachments'
import { resolveDesktopChatReferences } from '@gugu/core/host/worker-sessions'
import { createSqliteAgentAdmission as create, type AdmissionEffects } from '@gugu/agent-store/run/sqlite/admission'
export { type SqliteAgentChatInput, listActiveSqliteAgentRuns,
  registerSqliteAgentRun, admitSqliteBackgroundWake } from '@gugu/agent-store/run/sqlite/admission'

export const admissionEffects: AdmissionEffects = {
  readAgentSessionContext, projectAgentSessionGoal, claimDesktopChatAttachments,
  resolveReferences: (tx, owner, references, message, root) =>
    resolveDesktopChatReferences(tx, owner, references, message, undefined, false, undefined, root),
}
export const createSqliteAgentAdmission = create.bind(null, admissionEffects)
