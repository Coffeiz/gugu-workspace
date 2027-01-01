export type ApprovalMode = 'confirm' | 'smart' | 'full'
export type MediaContent = { type: 'image' | 'audio'; mimeType: string; data: string }
/** 历史消息可带回无法归一化的内容块，宿主按需展示。 */
export type AgentContent =
  | MediaContent
  | { type: 'text'; text: string }
  | { type: 'resource'; uri: string; title?: string }
  | { type: 'native'; kind: string; data: unknown }

export interface AgentMessage {
  asyncQuestion?: import('./ui.js').ExternalMessage['asyncQuestion']
  questionRecord?: import('./ui.js').AgentQuestionRecord
  id: string
  role: 'user' | 'assistant' | 'system' | 'tool' | 'context_compacted'
  content: readonly AgentContent[]
  tools?: import('./ui.js').ExternalToolCard[]
  nativeId?: string
  createdAt?: string
}

export type AgentRunEvent =
  | { type: 'message.delta'; messageId: string; text: string }
  | { type: 'message.completed'; message: AgentMessage }
  | {
      type: 'tool.updated'
      identity?: import('./ui.js').ExternalToolIdentity
      description?: string
      commandAction?: import('./ui.js').ExternalToolCard['commandAction']
      toolId: string
      title: string
      summary?: string
      input?: string
      durationMs?: number
      status: 'running' | 'completed' | 'failed' | 'cancelled'
    }
  | {
      type: 'permission.requested' | 'question.requested'
      interaction: Omit<import('./ui.js').ExternalInteraction, 'deliveryId'>
    }
  | { type: 'answer.confirmed'; requestId: string }
  | { type: 'interaction.closed'; requestId: string; expired?: boolean }
  | { type: 'context.compaction'; status: 'started' | 'completed'; messageId: string }
  | { type: 'run.cancelled' }
  | { type: 'run.completed' }
  | { type: 'run.failed'; code: string; message?: string; failure?: import('@gugu/model-gateway/run-failure').RunFailure }
  | { type: 'run.unknown' }
