import { antigravity } from './antigravity/index.js'
import { dsh } from './dsh/index.js'
import { minimax } from './minimax/index.js'
import { workbuddy } from './workbuddy/index.js'
import type { Rpc } from '../../rpc.js'
import type { AgentMessage, ApprovalMode } from '../../../shared/ir.js'
import type { Presence } from '../../catalog.js'
import type { HarnessUsage, ModelChoice, nativeProviders } from '../../../shared/ui.js'

type Providers = typeof nativeProviders
type AcpId = { [K in keyof Providers]: Providers[K]['protocol'] extends 'acp' ? K : never }[keyof Providers]
export type Command = (args: string[], timeout?: number, maxBuffer?: number) => Promise<{ stdout: string; stderr: string }>

export type AcpPermissionConfig = { configId: string; values: Partial<Record<ApprovalMode, string>> }

export interface AcpProvider {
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
