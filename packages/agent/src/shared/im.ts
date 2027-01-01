export interface ImConnectionIdentity {
  readonly ownerId: string
  readonly botId: string
  readonly platform: 'feishu' | 'qq' | 'wechat' | 'telegram'
}

export type ImConversationScope = ImConnectionIdentity & {
  readonly chatType: 'c2c' | 'group'
  readonly chatId: string | null
  readonly platformUserId: string
}

/** owner/Bot 必须来自连接配置；chat/user/event 必须来自已验证的平台事件。 */
export interface ImPreflightScope extends ImConversationScope {
  readonly eventId: string
  readonly botMentioned?: boolean
  /** 正式Gateway仅从永久准入收据的DB时刻注入；直接Host调用可显式不使用准入边界。 */
  readonly admissionCutoff?: string
}
export type ImSecretStage = { readonly status: 'none' | 'replay' | 'ended' }
  | { readonly status: 'pending_choice' | 'awaiting_secret'; readonly reference: string }
export type ImSecretAction = { readonly action: 'start' } | { readonly action: 'cancel' }
  | { readonly action: 'value'; readonly value: string }
export type ImSecretResult = { readonly status: 'awaiting_secret' | 'completed' | 'cancelled' | 'replay' | 'failed'; readonly fieldLabel?: string }
export type AttentionMode = 'quiet' | 'natural' | 'active' | 'autonomous'
export type AttentionKind = 'ALLOW_RUN' | 'DIRECT' | 'CONTINUE' | 'CAPABILITY_ACTION' | 'MEMBER_ACTIVE' | 'PROACTIVE' | 'EXCLUDED' | 'PASSIVE'

export type ImPlatform = ImConnectionIdentity['platform']
export type ImChatType = ImConversationScope['chatType']
