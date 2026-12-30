import type { ChatCommandOption } from '../composer/chatCommands'
import type { ChatMessage } from '../chatTypes'
import { inject, type Component, type InjectionKey } from 'vue'
import { useUiStore } from '@/stores/ui'

export const chatAgentBrandKey: InjectionKey<(name: string) => {
  name: string; driverId: string; icon: Component
} | undefined> = Symbol('chatAgentBrand')

// 外部编号对应桌面绑定，投递消息编号不能用来查询内置聊天历史；智能体页内也优先在当前页切换会话。
export function useSessionLink() {
  const link = inject<((id: number, message?: number | null) => (() => void) | undefined) | undefined>('agentSessionLink', undefined)
  return (id: number, message: number | null) => {
    const open = link?.(id, message)
    if (open) return open
    if (id > 2147483647) return
    return () => useUiStore().requestChatNavigation(id, message)
  }
}

export interface ChatPreferences {modelId:string|null; version:number; preferences:Record<string,string>}
export interface ChatModelCatalog {
  settings?(sessionId:number,input?:{modelId:string;version:number;effort?:string;importOnly?:boolean}):Promise<ChatPreferences>
  selectionKey: string | (() => string | null)
  modelSource?: (id: string) => ReturnType<typeof import('@/utils/modelProviders').modelOrigin>
  select(sessionId: number, id: string | null): Promise<void>
  read(sessionId: number): Promise<string | null>
  snapshot?(sessionId: number | null | undefined): {
    defaultId: string | null
    items: Array<{ id: string; model: string; provider?: string; free?: boolean; reasoningEfforts?: string[]; persistentReasoning?: boolean }>
  } | undefined
  list: (waitForRefresh?: boolean) => Promise<{
    defaultId?: string | null
    items: Array<{ id: string; model: string; provider?: string; free?: boolean; reasoningEfforts?: string[]; persistentReasoning?: boolean }>
    refreshing?: true
  }>
}

export const chatModelCatalogKey: InjectionKey<ChatModelCatalog> = Symbol('chatModelCatalog')

export const chatToolDetailsKey: InjectionKey<(
  sessionId: number, source: { kind: 'timeline'; messageId: number; index: number }
) => Promise<{ toolInput?: unknown; toolResult?: unknown }>> = Symbol('chatToolDetails')

export const chatSubagentSnapshotKey: InjectionKey<{
  read(sessionId: number, runId: string, childId: string): Promise<unknown>
  subscribe(listener: (sessionId?: number) => void): () => void
}> = Symbol('chatSubagentSnapshot')

export const chatSubagentLinkKey: InjectionKey<{
  resolveName(childId: string): string | undefined
  open(childId: string): boolean
}> = Symbol('chatSubagentLink')

export const chatCommandCatalogKey: InjectionKey<() => Promise<ChatCommandOption[]>> = Symbol('chatCommandCatalog')

export const chatBillingUrlKey: InjectionKey<() => string | undefined> = Symbol('chatBillingUrl')

export const chatAttachmentImageKey: InjectionKey<(id: string) => Promise<Blob>> = Symbol('chatAttachmentImage')
export const chatCitationSiteKey: InjectionKey<(url: string) => Promise<{ name: string | null }>> = Symbol('chatCitationSite')

export type ChatCalendarEvent = {
  id: number; title: string; date: string; time?: string | null; endTime?: string | null
}
export const chatCalendarEventsKey: InjectionKey<() => Promise<ChatCalendarEvent[]>> = Symbol('chatCalendarEvents')

export const chatRetryKey: InjectionKey<{
  available(message: ChatMessage): boolean
  retry(message: ChatMessage): Promise<void>
}> = Symbol('chatRetry')

export function isUnconfirmedOutcome(outcome: ChatMessage['runOutcome']) {
  return outcome?.status === 'unknown' || outcome?.errorCode === 'interaction_resume_timeout'
    || outcome?.errorCode === 'tool_result_unknown'
}

// 先定位最后一次发送，再检查结果，避免新消息成功后回退到旧失败记录。
export function latestRetryCandidate(messages: readonly ChatMessage[]) {
  const message = messages.findLast(item => item.role === 'user')
  if (!message || message.runOutcome?.status !== 'failed' || message.platformUserId) return
  if (isUnconfirmedOutcome(message.runOutcome) || /unknown|insufficient|desktop_storage_full/.test(message.runOutcome.errorCode ?? '')) return
  if (message.quotedText || message.text.startsWith('/')) return
  if (message.files?.length && (message.dbId == null || message.files.some(file => !file.attach_id || file.unavailable || file.quoted))) return
  if (message.text.trim() || message.files?.length || message.references?.length) return message
}
