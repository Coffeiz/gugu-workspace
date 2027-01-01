import type { HarnessUsage } from '@gugu/model-gateway/providers/usage-quota'
export { quotaPercent, resetParts, windowDuration, type QuotaWindow, type HarnessUsage } from '@gugu/model-gateway/providers/usage-quota'
export { workspaceIdentity, sameWorkspaceIdentity, type WorkspaceStat } from './workspace-identity.js'
import type { ApprovalMode, MediaContent } from './ir.js'
import type { DisplayReference } from './turn-context.js'
export { displayTurn, splitTurnContext, turnContextSuffix } from './turn-context.js'
export const nativeProviders = {
  codex: {
    usageInterval: 120_000,
    name: 'Codex', command: 'codex', protocol: 'app-server', activation: 'automatic', install: '安装 Codex CLI（npm i -g @openai/codex）后运行 codex login，完成后点击「重新检测」',
    effort: 'turn', switchWorkspace: true, approvals: ['confirm', 'smart', 'full'] as readonly ApprovalMode[], nativeDelete: true, syncCatalog: true,
  },
  antigravity: {
    usageInterval: 300_000,
    name: 'Antigravity', command: 'agy', protocol: 'acp', activation: 'manual', install: '安装 Antigravity CLI（agy）后点击「重新检测」，首次使用需 Google 登录',
    effort: 'variant', switchWorkspace: true, approvals: ['confirm', 'smart', 'full'] as readonly ApprovalMode[], nativeDelete: true, syncCatalog: true,
  },
  workbuddy: {
    usageInterval: 0,
    name: 'WorkBuddy', command: 'WorkBuddy', protocol: 'acp', activation: 'manual', install: '安装 WorkBuddy 桌面版后点击「重新检测」，首次使用需微信登录',
    // 原生会话按目录存储，草稿仍可在首次投递前更换目录。
    effort: 'variant', switchWorkspace: false, approvals: ['confirm', 'smart'] as readonly ApprovalMode[], nativeDelete: true, syncCatalog: false,
  },
  dsh: {
    usageInterval: 180_000,
    name: 'DeepSeek Harness', command: 'dsh', protocol: 'acp', activation: 'automatic', install: '安装 DeepSeek Harness（dsh）并配置 ACP 模型后，点击「重新检测」',
    effort: 'config', switchWorkspace: false, approvals: ['confirm', 'full'] as readonly ApprovalMode[], nativeDelete: true, syncCatalog: false,
  },
  minimax: {
    usageInterval: 0,
    name: 'MiniMax Code', command: 'mcode', protocol: 'acp', activation: 'automatic', install: '安装独立 CLI（npm i -g @minimax-ai/code）后运行 mcode login --profile gugu，完成后点击「重新检测」（桌面版不包含 mcode）',
    effort: 'config', switchWorkspace: false, approvals: ['confirm', 'smart', 'full'] as readonly ApprovalMode[], nativeDelete: false, syncCatalog: false,
  },
} as const
export const nativeDrivers = Object.keys(nativeProviders) as NativeDriver[]
export type ExternalAgentDriverId = 'gugu' | keyof typeof nativeProviders

export function supportsApprovalMode(driver: NativeDriver, mode: unknown): mode is ApprovalMode {
  return (mode === 'confirm' || mode === 'smart' || mode === 'full') &&
    nativeProviders[driver].approvals.includes(mode)
}

/** 将历史持久化值（含旧版 'auto'）归一化为当前驱动声明支持的审批档位。 */
export function normalizeApprovalMode(driver: NativeDriver, value: unknown): ApprovalMode {
  const supported = nativeProviders[driver].approvals
  if (value === 'auto') {
    return supported.includes('smart') && !supported.includes('full') ? 'smart'
      : supported.includes('full') ? 'full'
      : supported.includes('smart') ? 'smart'
      : 'confirm'
  }
  return supportsApprovalMode(driver, value) ? value : 'confirm'
}

export type ExternalAgentConnectionState =
  | 'unchecked'
  | 'not_installed'
  | 'incompatible'
  | 'installed'
  | 'needs_login'
  | 'available'
  | 'error'

export interface ExternalAgentCapabilities {
  nativeDelete?: boolean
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

export interface UsageSnapshot {
  usage?: HarnessUsage
  updatedAt?: number
  nextAt: number
  refreshing: boolean
  failed: boolean
  expired: boolean
}

export type ExternalProbeStage = 'discovery' | 'version' | 'startup' | 'handshake' | 'login'

export interface ExternalProbeFailure {
  driver: NativeDriver
  stage: ExternalProbeStage
  reason: 'failed' | 'incompatible' | 'authorization_required' | 'timeout' | 'rejected' | 'process_exited'
  elapsedMs: number
  interactive: boolean
}

export interface ExternalAgentConnection {
  failureStage?: ExternalProbeStage
  enabled?: boolean
  showUsage?: boolean
  lastApproval?: ApprovalMode
  customLocation?: boolean
  usageState?: UsageSnapshot
  driverId: ExternalAgentDriverId
  displayName: string
  mcpEnabled?: boolean
  cliCommand: string
  state: ExternalAgentConnectionState
  version?: string
  accountLabel?: string
  statusMessage?: string
  lastCheckedAt?: string
  installHint: string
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
  | 'recovered'
  | 'acknowledged'
  | 'unknown'

export function isExternalRunActive(state: ExternalDeliveryState) {
  return state === 'recorded' || state === 'running' || state === 'waiting' || state === 'stopping'
}

export interface ExternalToolIdentity {
  toolName?: string
  serverName?: string
  nativeTitle?: string
  businessToolName?: string
  action?: 'read' | 'edit' | 'delete' | 'search' | 'execute' | 'fetch' | 'image' | 'generate_image'
}

export interface ExternalToolCard extends ExternalToolIdentity {
  description?: string
  commandAction?: 'read' | 'directory' | 'search' | 'command'
  toolId: string
  title: string
  summary?: string
  input?: string
  durationMs?: number
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown'
  startedAt?: string
  updatedAt: string
}

export interface ExternalInteractionOption {
  id: string
  label: string
  kind: 'allow_once' | 'deny'
  /** 问卷的控制项（提交所选、跳过），不是可选答案，界面按控制按钮展示。 */
  control?: 'submit' | 'skip'
}

export interface ExternalQuestion {
  multiple?: boolean
  id: string
  title: string
  options: string[]
  descriptions?: string[]
  allowCustom: boolean
}

export interface ExternalInteraction {
  cancelOptionId?: string
  answerGroup?: { id: string; question: string; selected?: string }
  questions?: ExternalQuestion[]
  dynamicQuestion?: boolean
  continuation?: boolean
  asyncItemId?: string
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

/** 历史回放的展示摘要：只替换气泡呈现，不改变原生记录、模型输入和消息角色。 */
export type AgentNotice = { kind: 'agent-wait' | 'background-task'; text: string }

/** 原生历史里的问卷作答记录，由展示层还原为咕咕原生问答摘要。 */
export interface AgentQuestionRecord {
  items: readonly { question: string; answer: string }[]
}

export interface ExternalMessage {
  media?: readonly MediaContent[]
  fileLabels?: readonly string[]
  unsent?: boolean
  references?: DisplayReference[]
  id: string
  role: 'user' | 'assistant' | 'system' | 'context_compacted'
  text: string
  createdAt: string
  streaming?: boolean
  tools?: readonly ExternalToolCard[]
  handoffFrom?: MessageOrigin
  notice?: AgentNotice
  questionRecord?: AgentQuestionRecord
  asyncQuestion?: { itemId: string; questions: ExternalQuestion[] }
}

export interface MessageOrigin {
  sessionNumber: number
  sessionTitle: string
  driverId: ExternalAgentDriverId
}

export interface ExternalSessionSummary {
  /** 已绑定的原生投递及当前阻塞的交互。旧快照缺失时只恢复画面。 */
  deliveryId?: string
  interactionId?: string
  draftSession?: boolean
  sessionNumber?: number
  id: string
  driverId: ExternalAgentDriverId
  nativeSessionId?: string
  title: string
  workspace: string
  state: ExternalDeliveryState
  updatedAt: string
  messageCount: number
  hasPendingInteraction: boolean
  lastPreview: string
}

export interface ModelChoice {
  group?: string
  name?: string
  image?: boolean
  audio?: boolean
  efforts?: string[]
  family?: string
  variant?: string
  id: string
  label: string
}
export interface QueuedAttachmentMeta {
  name: string
  kind: 'image' | 'audio' | 'file'
  mimeType?: string
  mediaIndex?: number
  reference?: string
}

export interface QueuedInput {
  clientId: string
  key: number
  version: number
  text: string
  attachments: number
  attachmentItems?: QueuedAttachmentMeta[]
}
export type QueueChange =
  | { kind: 'resume' }
  | { kind: 'hold' | 'release'; key: number; version: number }
  | { kind: 'remove'; key: number; version: number }
  | { kind: 'edit'; key: number; version: number; text: string }
  | { kind: 'move'; key: number; target: number; expectedOrder: number[] }
  | { kind: 'steer'; key: number; version: number; delivery: string }

export interface ExternalSessionDetail extends ExternalSessionSummary {
  answerDelivery?: 'submitted' | 'confirmed' | 'unknown'
  queue?: QueuedInput[]
  queuePaused?: boolean
  compacting?: boolean
  persistentRun?: boolean
  /** 本轮在宿主开始执行的 Unix 毫秒时间，非厂商截止时间。 */
  persistentStartedAt?: number
  steerDelivery?: string
  titleSync?: 'local' | 'pending' | 'synced' | 'failed'
  revision?: number
  directoryId?: string
  approval?: ApprovalMode
  effort?: string
  commands?: readonly { name: string; description: string; hint?: string }[]
  models?: readonly ModelChoice[]
  selectedModelId?: string
  messages: readonly ExternalMessage[]
  pendingInteraction: ExternalInteraction | null
  runFailure?: import('@gugu/model-gateway/run-failure').RunFailure
  lastError?: string
}

export type NativeDriver = Exclude<ExternalAgentDriverId, 'gugu'>
export interface CreateExternalSessionInput {
  approval?: ApprovalMode
  driverId: ExternalAgentDriverId
  workspace: string
  title?: string
}
export type * from './contracts.js'
export type * from './ir.js'
import { externalAgentsManifest } from '../manifest.js'
export const externalChannel = 'gugu:external-agents:v' + externalAgentsManifest.apiVersion
export type Answer = { optionId?: string; answer?: string }
export type Command =
  | { action: 'configure'; driverId: NativeDriver; option: 'enabled' | 'showUsage'; enabled: boolean; confirmed?: boolean }
  | { action: 'signOut'; driverId: 'antigravity'; confirmed: true }
  | { action: 'models'; driverId: NativeDriver }
  | { action: 'usage'; driverId: NativeDriver; force?: boolean }
  | { action: 'locate' | 'installations'; driverId: NativeDriver }
  | { action: 'selectInstallation'; driverId: NativeDriver; key: string }
  | { action: 'probe'; driverId: NativeDriver; force?: boolean; login?: boolean; cached?: boolean }
  | { action: 'create'; id: string; input: CreateExternalSessionInput }
  | { action: 'list' }
  | { action: 'catalog'; driverId: NativeDriver; force?: boolean }
  | { action: 'historyReference'; id: string; message: string; reference: string }
  | { action: 'viewedImage'; id: string; path: string }
  | { action: 'queueMedia'; id: string; key: number; version: number; index: number }
  | { action: 'queueTake'; id: string; key: number; version: number }
  | { action: 'read' | 'cancel' | 'reconcile'; id: string }
  | { action: 'removeLocal'; id: string; confirmed: true; sessionNumber: number; updatedAt: string }
  | { action: 'delete'; id: string; confirmed: true; missingOnly?: true }
  | { action: 'mcp'; driverId: NativeDriver; enabled: boolean }
  | { action: 'rename'; id: string; title: string }
  | { action: 'workspace'; id: string; workspace: string; revision: number }
  | { action: 'model'; id: string; model: string; effort?: string }
  | { action: 'approval'; id: string; mode: ApprovalMode; revision: number }
  | {
      action: 'send'
      enqueue?: true
      directoryId?: string
      id: string
      clientId: string
      text: string
      files?: MediaContent[]
      references?: string[]
    }
  | { action: 'queue'; id: string; change: QueueChange }
  | { action: 'respond'; id: string; requestId: string; payload: Answer }

export { dispatchReceipt, preferenceReceipt } from './session-results.js'
