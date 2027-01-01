import { antigravity } from './antigravity/index.js'
import { dsh } from './dsh/index.js'
import { minimax } from './minimax/index.js'
import { workbuddy } from './workbuddy/index.js'
import type { Frame, Rpc } from '../../rpc.js'
import type { AgentMessage, ApprovalMode } from '../../../shared/ir.js'
import type { Presence } from '../../catalog.js'
import type { AgentNotice, AgentQuestionRecord, ExternalInteractionOption, HarnessUsage, ModelChoice, NativeDriver, nativeProviders } from '../../../shared/ui.js'

type Providers = typeof nativeProviders
type AcpId = { [K in keyof Providers]: Providers[K]['protocol'] extends 'acp' ? K : never }[keyof Providers]
export type Command = (args: string[], timeout?: number, maxBuffer?: number) => Promise<{ stdout: string; stderr: string }>

type AcpPermissionConfig = { configId: string; values: Partial<Record<ApprovalMode, string>> }

export interface AcpPermissionQuestion {
  cancelOptionId?: string
  answerGroup?: import('../../../shared/ui.js').ExternalInteraction['answerGroup']
  description: string
  options: ExternalInteractionOption[]
}

export interface AcpProvider {
  replayQuestions?(): (update: Frame) => AgentQuestionRecord | undefined
  pendingQuestion?(update: Frame): import('../questions.js').QuestionRequest | undefined
  /** 未匹配返回 undefined，已识别但不安全的请求返回 null，禁止转为权限。 */
  nativeQuestion?(p: Frame): import('../questions.js').QuestionRequest | null | undefined
  conversationGateway?(): {
    env: Record<string, string>
    banner(line: string): void
    rename(id: string, workspace: string, title: string, validate: () => Promise<void>): Promise<void>
    remove(id: string, workspace: string, missingOnly: boolean, validate: () => Promise<void>): Promise<void>
  }
  renameSession?(sessionId: string, workspace: string, title: string, command: Command): Promise<string>
  removeSession?(sessionId: string, workspace: string, command: Command): Promise<void>
  deferCreation?: boolean
  workspaceProcess?: boolean
  permission?: 'once' | Partial<Record<ApprovalMode, string>> | AcpPermissionConfig
  listModels?(command: Command): Promise<ModelChoice[]>
  usage?(version: string, command: Command): Promise<HarnessUsage | undefined>
  history?(sessionId: string, workspace: string, command: Command): Promise<AgentMessage[]>
  /** 识别该客户端原生写入历史的系统提示文本；只有声明它的驱动才做展示投影。 */
  historyNotice?(raw: string): AgentNotice | undefined
  /** 识别该客户端原生写入历史的问卷作答记录；只有声明它的驱动才做展示投影。 */
  historyQuestion?(raw: string): AgentQuestionRecord | undefined
  /** 识别该客户端借用 session/request_permission 承载的提问；未匹配时按普通权限处理。 */
  permissionQuestion?(p: Frame): AcpPermissionQuestion | undefined
  conversations?: {
    list(ids: ReadonlySet<string>, command: Command): Promise<Map<string, Presence>>
    inspect(id: string, command: Command): Promise<Presence>
    remove(id: string, command: Command): Promise<void>
  }
  diagnoseFailure?(root: string, pid: number, session: string, start: number, end: number):
    Promise<import('@gugu/model-gateway/run-failure').RunFailure | undefined>
  profile?(): string
  bundledEnv?(): Promise<Record<string, string>>
  activation?: {
    ready(): Promise<boolean>
    remember(enabled: boolean): Promise<void>
  }
  args(mode: ApprovalMode): string[]
  identity(command: Command, rpc: Pick<Rpc, 'call'>, login?: boolean): Promise<string>
  requireReplay: boolean
}

export const acpProviders: Record<AcpId, AcpProvider> = { antigravity, dsh, minimax, workbuddy }

/** 按驱动取原生历史文本的 notice 投影；Codex 不是 ACP 驱动，未声明投影。 */
export function driverHistoryNotice(driver: NativeDriver, raw: string): AgentNotice | undefined {
  return driver === 'codex' ? undefined : acpProviders[driver]?.historyNotice?.(raw)
}

/** 按驱动取原生历史文本的问卷记录投影；未声明投影的驱动保留原文。 */
export function driverHistoryQuestion(driver: NativeDriver, raw: string): AgentQuestionRecord | undefined {
  return driver === 'codex' ? undefined : acpProviders[driver]?.historyQuestion?.(raw)
}

/** 按驱动识别借用权限请求承载的提问；Codex 不是 ACP 驱动，不参与识别。 */
export function driverPermissionQuestion(driver: NativeDriver, p: Frame): AcpPermissionQuestion | undefined {
  return driver === 'codex' ? undefined : acpProviders[driver]?.permissionQuestion?.(p)
}
