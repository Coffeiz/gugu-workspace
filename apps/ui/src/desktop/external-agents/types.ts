/** 桌面端「智能体」前端契约；与 @gugu/external-agents 目标 ./contracts 保持一致，便于 Phase 3 直接切换为真实 IPC 桥接。 */

export type ExternalAgentDriverId = 'gugu' | 'codex' | 'antigravity'

export type ExternalAgentConnectionState =
  | 'not_installed'
  | 'incompatible'
  | 'needs_login'
  | 'available'
  | 'error'

export interface ExternalAgentCapabilities {
  discover: boolean
  readHistory: boolean
  resume: boolean
  cancel: boolean
  permission: boolean
  question: boolean
  modelSelect: boolean
  image: boolean
  audio: boolean
  embeddedContext: boolean
}

export interface ExternalModelOption {
  id: string
  label: string
  description?: string
}

export interface ExternalAttachment {
  id: string
  name: string
  kind: 'image' | 'audio' | 'file'
  mimeType: string
  sizeBytes: number
  previewUrl?: string
  durationSecs?: number
}

export interface ExternalAgentConnection {
  driverId: ExternalAgentDriverId
  displayName: string
  cliCommand: string
  state: ExternalAgentConnectionState
  version?: string
  accountLabel?: string
  statusMessage?: string
  lastCheckedAt?: string
  installHint: string
  models?: readonly ExternalModelOption[]
  defaultModelId?: string
  capabilities: ExternalAgentCapabilities
}

export type ExternalDeliveryState =
  | 'idle'
  | 'recorded'
  | 'running'
  | 'waiting'
  | 'stopping'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'unknown'

export interface ExternalToolCard {
  toolId: string
  title: string
  summary?: string
  status: 'running' | 'completed' | 'failed'
  updatedAt: string
}

export interface ExternalInteractionOption {
  id: string
  label: string
  kind: 'allow_once' | 'deny'
}

export interface ExternalInteraction {
  requestId: string
  deliveryId: string
  kind: 'permission' | 'question'
  title: string
  target?: string
  risk?: 'low' | 'medium' | 'high'
  description: string
  options?: readonly ExternalInteractionOption[]
  placeholder?: string
  createdAt: string
  expired?: boolean
}

export interface ExternalMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  createdAt: string
  streaming?: boolean
  attachments?: readonly ExternalAttachment[]
  tools?: readonly ExternalToolCard[]
  handoffFrom?: {
    sessionId: string
    sessionTitle: string
    driverId: ExternalAgentDriverId
  }
}

export interface ExternalSessionSummary {
  id: string
  driverId: ExternalAgentDriverId
  nativeSessionId: string
  title: string
  workspace: string
  state: ExternalDeliveryState
  updatedAt: string
  messageCount: number
  hasPendingInteraction: boolean
  lastPreview: string
}

export interface ExternalSessionDetail extends ExternalSessionSummary {
  messages: readonly ExternalMessage[]
  selectedModelId?: string
  pendingInteraction: ExternalInteraction | null
  lastError?: string
}

export interface ExternalAgentsEvent {
  type:
    | 'message.delta'
    | 'message.completed'
    | 'tool.updated'
    | 'interaction.requested'
    | 'interaction.closed'
    | 'state.changed'
    | 'run.completed'
    | 'run.failed'
    | 'run.cancelled'
    | 'run.unknown'
  sessionId: string
  deliveryId?: string
  messageId?: string
  text?: string
  message?: ExternalMessage
  tool?: ExternalToolCard
  interaction?: ExternalInteraction
  requestId?: string
  state?: ExternalDeliveryState
  errorMessage?: string
}

export interface CreateExternalSessionInput {
  driverId: ExternalAgentDriverId
  workspace: string
  title?: string
  initialPrompt?: string
}

export interface HandoffInput {
  sourceSessionId: string
  targetSessionId: string
  excerpt: string
}

export interface ExternalAgentsService {
  readonly isMock: boolean
  listConnections(): Promise<readonly ExternalAgentConnection[]>
  probeConnection(driverId: ExternalAgentDriverId): Promise<ExternalAgentConnection>
  listSessions(): Promise<readonly ExternalSessionSummary[]>
  getSession(sessionId: string): Promise<ExternalSessionDetail | null>
  createSession(input: CreateExternalSessionInput): Promise<ExternalSessionDetail>
  setSessionModel(sessionId: string, modelId: string): Promise<ExternalSessionDetail>
  sendMessage(
    sessionId: string,
    text: string,
    onEvent: (event: ExternalAgentsEvent) => void,
    attachments?: readonly ExternalAttachment[],
  ): Promise<void>
  respondInteraction(
    sessionId: string,
    requestId: string,
    payload: { optionId?: string; answer?: string },
    onEvent: (event: ExternalAgentsEvent) => void,
  ): Promise<void>
  cancelTurn(sessionId: string): Promise<ExternalSessionDetail>
  reconcileSession(sessionId: string): Promise<ExternalSessionDetail>
  handoffExcerpt(input: HandoffInput, onEvent: (event: ExternalAgentsEvent) => void): Promise<void>
  unlinkSession(sessionId: string): Promise<void>
}
