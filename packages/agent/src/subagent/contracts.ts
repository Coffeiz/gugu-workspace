import type { RunIdentity } from '../models.js'

export interface DelegatedAgentInput {
  task: string
  files?: import('../attachments/transfer.js').TransferFile[]
  resourceRefs?: readonly string[]
  allowBackgroundReport?: boolean
}

export interface DelegatedAgentLaunch {
  identity: RunIdentity
  workspaceFingerprint?: string
  childId?: string
  previousRunId?: string
  parent: RunIdentity
  input: DelegatedAgentInput
  modelIdentity: string
  modelId?: string
}

export type DelegatedAgentOutcome =
  | { status: 'completed' | 'partial'; finalMessage: string; reportRef?: string }
  | { status: 'failed' | 'cancelled'; reasonCode: string }
