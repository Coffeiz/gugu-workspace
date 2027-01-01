import { selectScheduledAgentScene } from '../policy.js'
import { loadContextData } from '../../context/prepare.js'
import { assembleScheduledTaskContext } from './context.js'
import type { ContextSourceSelection, Json, RunIdentity } from '../../models.js'
import type { ContextDataPorts, ContextSourcePorts } from '../../ports.js'

function preferences(value: Json | undefined): Record<string, Json> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, Json> : {}
}

type ScheduledTaskExecutionPlan = {
  id: string
  ownerId: string
  name: string
  payload: string
  modelId?: string
  fireAt?: number
  executionMode?: 'reminder' | 'instruction'
  channels: readonly string[]
  deliveryTargets: Readonly<Record<string, unknown>>
  groupScope?: Readonly<{
    ownerId: string
    platform: 'qq' | 'feishu' | 'telegram'
    botId: string
    scopeType: 'group'
    scopeId: string
  }>
  authorizedTools: readonly string[]
  emailAttachmentFilePaths: readonly string[]
  workspaceId: number | null
  filesystemGrantId: number | null
}


export function createScheduledTaskContextLoader(options: {
  data: Pick<ContextDataPorts, 'loadTimezone' | 'loadStylePreferences' | 'loadMemory' | 'loadImChannels'>
    & Partial<Pick<ContextDataPorts, 'loadProjects' | 'loadEvents' | 'loadFilesOverview' | 'loadKnowledge'>>
  loadGroupStyle?: ContextDataPorts['loadStylePreferences']
  builder: ContextSourcePorts['builder']
  now(): number
  currentTimeReminder?: boolean
  memoryEnabled: boolean
  identity: RunIdentity
  task: Pick<ScheduledTaskExecutionPlan, 'id' | 'ownerId' | 'payload' | 'groupScope'> & Partial<Pick<ScheduledTaskExecutionPlan, 'channels'>>
  model: { modelIdentity: string; contextWindow: number; accessScopeHash: string }
  prompt: string
}) {
  const { builder, now, prompt, task } = options
  const identity = { ...options.identity }
  const { modelIdentity, contextWindow, accessScopeHash } = options.model
  if (identity.ownerId !== options.task.ownerId || identity.sessionId !== `scheduled-task:${options.task.id}`)
    throw new Error('定时任务上下文身份不匹配')

  const selection: ContextSourceSelection = {
    modelIdentity, contextWindow, locale: 'zh-CN', groupChat: Boolean(options.task.groupScope), workspaceBinding: null,
    scene: selectScheduledAgentScene(task.channels),
    contextPolicy: { loadOwnerContext: true, memoryEnabled: options.memoryEnabled },
  }
  const dataPorts: ContextDataPorts = {
    async loadProjects() { return [] },
    async loadEvents() { return [] },
    async loadFilesOverview() { return {} },
    async loadKnowledge() { return [] },
    ...options.data,
    // 定时任务不读取最近笔记；群资料已由定时执行用例独立核验并注入。
    async loadNotes() { return [] },
    async loadImMemory() { return {} },
  }

  return async (candidate: RunIdentity, signal: AbortSignal) => {
    if (candidate.ownerId !== identity.ownerId || candidate.sessionId !== identity.sessionId || candidate.runId !== identity.runId)
      throw new Error('定时任务上下文身份不匹配')

    const data = await loadContextData(identity, selection.contextPolicy, dataPorts, signal, options.task.payload)
    // 群投递与 owner 任务读取同一份资料，只在已有人格设置上叠加群人格。
    if (task.groupScope && options.loadGroupStyle)
      data.stylePreferences = { ...preferences(data.stylePreferences), ...preferences(await options.loadGroupStyle(identity, signal)) }
    const style = data.stylePreferences
    const locale = style && typeof style === 'object' && !Array.isArray(style) ? style.locale : undefined
    const selected = typeof locale === 'string' ? { ...selection, locale } : selection
    const input = assembleScheduledTaskContext({ builder, data, selection: selected, identity, prompt,
      ...(options.currentTimeReminder === false ? {} : { now }) })
    return { modelIdentity, contextWindow, accessScopeHash, input }
  }
}
