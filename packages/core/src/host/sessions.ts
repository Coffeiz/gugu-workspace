export { type InitialSessionPorts } from '../sessions/creation-settings.js'

export { describeDesktopConfirmation, type DesktopConfirmationAction, type DescribeConfirmationTarget } from '../sessions/confirmation-description.js'



export { desktopFileReferenceKey, droppedFileReferenceId, readDesktopTurnReferences, resolveDesktopChatReferences, workspaceFileReferenceId } from '../sessions/desktop-references.js'
export { sessionWorkspaceDirectories, createDesktopAgentSession, createSqliteAgentExecutionPhaseReader, listDesktopAgentSessions, manageDesktopSessionShellMode, manageDesktopSessionWorkspace } from '../sessions/desktop.js'

export {sessionSettings,type SessionSettings,type SessionSettingsInput} from '../sessions/model-settings.js'
export { sessionWorkspaceChange, finishWorkspaceChange, workspaceChangeRejection } from '../sessions/workspace-change.js'

export { inheritedSessionApproval, isOrdinarySessionQuestion, createSessionApprovalCommand, sessionAutomatic, initializeSessionApproval, type SessionApproval, type SessionApprovalCommand, type ApprovalMode } from '../sessions/approval.js'
export * from '../sessions/tracking.js'
export * from '../sessions/im-reply.js'

export * from '../attachments/transfer.js'

export { type DesktopChatAttachmentInput } from '../attachments/desktop-store.js'
export { createFirstTurnTitleWriter } from '../sessions/title.js'
export { projectAgentSessionGoal } from '../sessions/list.js'

export { BackgroundShell } from '../terminals/agent-shell-tasks.js'
export { taskQuery } from '../terminals/agent-shell-tasks.js'
export { taskViewQuery } from '../terminals/agent-shell-tasks.js'
export { manageBackground } from '../terminals/agent-shell-manage.js'
