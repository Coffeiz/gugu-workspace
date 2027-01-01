import { downloadSendFileImage } from '@gugu/agent/tools/files/send-file-image'
import { type LinkButton } from '@gugu/agent/tools/im/link-buttons'
import type { DesktopAppearancePreferences } from '@gugu/core/desktop'
import type { RunEvent } from '@gugu/agent/models'
import type { safeStorage } from 'electron'
import { createImEventReply, imOutboundMediaLimits, parseImReceivedMessage, sendImMedia, sendImLinkButtons, type ImConnectionIdentity, type ImLinkButtonWire } from '@gugu/gateway'
import { readDesktopAgentAttachmentContent } from '../../../agent/attachments.js'
import type { createDesktopFileService } from '../../../files/service.js'
import { desktopImEventKey } from '../inbound/inbox.js'

type DesktopImMediaRouteBase = {
  connection: ImConnectionIdentity
  connectionId: string
  signal: AbortSignal
  authorize(): Promise<boolean>
  media?: Parameters<typeof sendImMedia>[0]['platform']
  linkMedia?: ImLinkButtonWire
  sendReply?: (reply: NonNullable<ReturnType<typeof createImEventReply>>, replyContext?: string, senderName?: string) => Promise<string | { outcome: string }>
  sendPrompt?: (prompt: { prompt_id: number; title?: string; body?: string; options: { id: string; label: string; token: string }[] }, recipient: string) => Promise<string | null>
  createStream?: (target: { eventKey: string; runId: string; sessionId: number; messageId: string; referenceMessageId?: string; preferences?: DesktopAppearancePreferences; inMemory?: boolean }) => Promise<{ project(event: RunEvent): Promise<'accepted' | 'rejected' | 'unknown'>; close(): Promise<void> } | undefined>
  readPreferences?: () => Promise<DesktopAppearancePreferences>
}
export type DesktopImMediaRoute = DesktopImMediaRouteBase & (
  | { userId: string; group?: never }
  | { group: { id: string; ownerPlatformUserId: string;
    authorizeMessage?(event: ReturnType<typeof parseImReceivedMessage>): Promise<boolean>;
    authorizeFile(event: ReturnType<typeof parseImReceivedMessage>): Promise<boolean> }; userId?: never }
)

export function createDesktopImAttachmentSender(directory: string,
  encryption: Pick<typeof safeStorage, 'decryptStringAsync'>,
  onQqUploadFailure?: Parameters<typeof sendImMedia>[0]['onQqUploadFailure'],
  onQqMessageFailure?: Parameters<typeof sendImMedia>[0]['onQqMessageFailure']) {
  const routes = new Map<string, DesktopImMediaRoute>()
  const wakeStreams = new Map<string, { stream: { project(event: RunEvent): Promise<'accepted' | 'rejected' | 'unknown'>; close(): Promise<void> } | null; outcome?: 'accepted' | 'rejected' | 'unknown' }>()
  const key = (platform: string, connectionId: string) => `${platform}:${connectionId}`
  return {
    register(route: DesktopImMediaRoute) {
      const id = key(route.connection.platform, route.connectionId)
      routes.set(id, route)
      return () => { if (routes.get(id) === route) routes.delete(id) }
    },
    resolveGroupTarget(platform: unknown, connectionId: unknown) {
      if (typeof platform !== 'string' || typeof connectionId !== 'string') return null
      const route = routes.get(key(platform, connectionId))
      if (!route?.group) return null
      return {
        platform: route.connection.platform,
        botId: route.connection.botId,
        boundUserId: route.group.ownerPlatformUserId,
        chatType: 'group' as const,
        recipient: route.group.id,
      }
    },
    async replyWake(params: Record<string, unknown>, signal: AbortSignal) {
      const { platform, connectionId, eventKey, sealedEvent, text, deliveryId } = params
      if (typeof platform !== 'string' || typeof connectionId !== 'string' || typeof eventKey !== 'string'
        || typeof sealedEvent !== 'string' || sealedEvent.length > 48_000 || typeof deliveryId !== 'string'
        || typeof text !== 'string' || !text.trim() || text.length > 8192) return 'rejected'
      const id = key(platform, connectionId)
      const route = routes.get(id)
      // 重启扫描可能早于路由注册，只有明确未开始发送时才允许队列重试。
      if (!route && params.recoverable === true && !signal.aborted) return 'unavailable'
      if (!route?.sendReply || signal.aborted || route.signal.aborted) return 'rejected'
      const sealed = await encryption.decryptStringAsync(Buffer.from(sealedEvent, 'base64'))
      const envelope = JSON.parse(sealed.result) as { event: unknown; replyContext?: unknown }
      const event = parseImReceivedMessage(route.connection, envelope.event)
      const context = envelope.replyContext
      if (desktopImEventKey(event) !== eventKey || (context !== undefined &&
        (typeof context !== 'string' || (platform !== 'wechat' && platform !== 'feishu')))
        || (platform === 'wechat' && !context)) return 'rejected'
      if (route.group) {
        if (event.scope.chatType !== 'group' || event.scope.chatId !== route.group.id
          || event.scope.platformUserId !== route.group.ownerPlatformUserId
          || !await route.group.authorizeMessage?.(event)) return 'rejected'
      } else if (event.scope.chatType !== 'c2c' || event.scope.platformUserId !== route.userId) return 'rejected'
      if (!await route.authorize() || signal.aborted || route.signal.aborted || routes.get(id) !== route) return 'rejected'
      const reply = createImEventReply(event, { ownerId: route.connection.ownerId, deliveryId, text })
      if (!reply) return 'rejected'
      const result = platform === 'qq' && route.group && event.platformUserName
        ? await route.sendReply(reply, context, event.platformUserName)
        : await route.sendReply(reply, context)
      return typeof result === 'string' ? result : result.outcome
    },
    async wakeStream(params: Record<string, unknown>, signal: AbortSignal): Promise<'accepted' | 'rejected' | 'unknown' | 'unavailable'> {
      const { platform, connectionId, eventKey, sealedEvent, runId, sessionId, action, runEvent } = params
      if (typeof platform !== 'string' || typeof connectionId !== 'string' || typeof runId !== 'string'
        || (action !== 'project' && action !== 'close')) return 'unavailable'
      const streamKey = `${platform}:${connectionId}:${runId}`
      if (action === 'close') {
        const entry = wakeStreams.get(streamKey)
        wakeStreams.delete(streamKey)
        await entry?.stream?.close().catch(() => {})
        return entry?.outcome ?? 'unavailable'
      }
      if (typeof eventKey !== 'string' || typeof sealedEvent !== 'string' || sealedEvent.length > 48_000
        || typeof sessionId !== 'number' || !Number.isSafeInteger(sessionId)
        || !runEvent || typeof runEvent !== 'object' || Array.isArray(runEvent)) return 'unavailable'
      const id = key(platform, connectionId)
      const route = routes.get(id)
      if (!route?.createStream || route.group || signal.aborted || route.signal.aborted) return 'unavailable'
      let entry = wakeStreams.get(streamKey)
      if (!entry) {
        const sealed = await encryption.decryptStringAsync(Buffer.from(sealedEvent, 'base64'))
        const envelope = JSON.parse(sealed.result) as { event: unknown }
        const event = parseImReceivedMessage(route.connection, envelope.event)
        if (desktopImEventKey(event) !== eventKey || event.scope.chatType !== 'c2c' || event.scope.platformUserId !== route.userId)
          return 'unavailable'
        if (!await route.authorize() || signal.aborted || route.signal.aborted || routes.get(id) !== route)
          return 'unavailable'
        const preferences = await route.readPreferences?.().catch(() => undefined)
        const stream = await route.createStream({
          eventKey, runId, sessionId, messageId: event.eventId, referenceMessageId: event.platformMessageId,
          preferences, inMemory: true,
        })
        entry = { stream: stream ?? null }
        wakeStreams.set(streamKey, entry)
      }
      if (!entry.stream) return 'unavailable'
      if (entry.outcome === 'rejected' || entry.outcome === 'unknown') return entry.outcome
      if (!await route.authorize() || signal.aborted || route.signal.aborted || routes.get(id) !== route)
        return 'rejected'
      const outcome = await entry.stream.project(runEvent as RunEvent)
      entry.outcome = outcome
      return outcome
    },
    async sendPrompt(platform: unknown, connectionId: unknown, prompt: unknown): Promise<string | null> {
      if (typeof platform !== 'string' || typeof connectionId !== 'string' || !prompt || typeof prompt !== 'object') return null
      const route = routes.get(key(platform, connectionId))
      if (!route?.sendPrompt || !route.userId) return null
      if (!await route.authorize()) return null
      return await route.sendPrompt(
        prompt as { prompt_id: number; title?: string; body?: string; options: { id: string; label: string; token: string }[] },
        route.userId,
      )
    },
    async sendLinks(params: Record<string, unknown>, signal: AbortSignal) {
      const { platform, connectionId, eventKey, sealedEvent, message, buttons } = params
      if (typeof platform !== 'string' || typeof connectionId !== 'string' || typeof eventKey !== 'string'
        || typeof sealedEvent !== 'string' || sealedEvent.length > 48_000 || typeof message !== 'string' || !Array.isArray(buttons))
        return { status: 'failed', delivery: 'none', buttonCount: 0 }
      const id = key(platform, connectionId)
      const route = routes.get(id)
      if (!route?.linkMedia) return { status: 'failed', delivery: 'none', buttonCount: 0 }
      const active = AbortSignal.any([route.signal, signal])
      const sealed = await encryption.decryptStringAsync(Buffer.from(sealedEvent, 'base64'))
      const envelope = JSON.parse(sealed.result) as { event: unknown; replyContext?: unknown }
      const event = parseImReceivedMessage(route.connection, envelope.event)
      const { chatType, chatId, platformUserId } = event.scope
      const group = route.group
      if (desktopImEventKey(event) !== eventKey || (group
        ? chatType !== 'group' || chatId !== group.id
        : chatType !== 'c2c' || platformUserId !== route.userId))
        return { status: 'failed', delivery: 'none', buttonCount: 0 }
      const authorize = async () => !active.aborted && routes.get(id) === route && await route.authorize()
        && (!group || await group.authorizeMessage?.(event) === true) && !active.aborted && routes.get(id) === route
      const context = typeof envelope.replyContext === 'string' ? envelope.replyContext : undefined
      return sendImLinkButtons({
        wire: route.linkMedia, recipient: group ? group.id : platformUserId, chatType,
        contextToken: context, message, buttons: buttons as LinkButton[], signal: active, authorize,
      })
    },
    async send(params: Record<string, unknown>, signal?: AbortSignal, readFile?: ReturnType<typeof createDesktopFileService>['agentReadSendFile'],
      openImage?: Parameters<typeof downloadSendFileImage>[1], authorizeRemoteGroup?: (signal: AbortSignal) => Promise<boolean>) {
      const unavailable = params.fileRevision ? 'delivery_failed' as const : 'rejected' as const
      const { platform, connectionId, eventKey, sealedEvent, attachId, attachment, filePath, hostIdentity, url } = params
      if (typeof platform !== 'string' || typeof connectionId !== 'string' || typeof eventKey !== 'string'
        || typeof sealedEvent !== 'string' || sealedEvent.length > 48_000
        || (url !== undefined && (typeof url !== 'string' || url.length > 4096 || attachId !== undefined || filePath !== undefined || !openImage))
        || (url === undefined && filePath === undefined && (typeof attachId !== 'string' || !/^[0-9a-f]{32}$/.test(attachId)))
        || (filePath !== undefined && (typeof filePath !== 'string' || attachId !== undefined || !readFile))
        || (hostIdentity !== undefined && typeof hostIdentity !== 'string')) return unavailable
      const id = key(platform, connectionId)
      const route = routes.get(id)
      if (!route?.media) return unavailable
      const active = AbortSignal.any([route.signal, ...(signal ? [signal] : [])])
      const authorize = async () => !active.aborted && routes.get(id) === route && await route.authorize() && !active.aborted && routes.get(id) === route
      let started = false
      try {
        if (!await authorize()) return unavailable
        const sealed = await encryption.decryptStringAsync(Buffer.from(sealedEvent, 'base64'))
        const envelope = JSON.parse(sealed.result) as { event: unknown; replyContext?: unknown }
        const event = parseImReceivedMessage(route.connection, envelope.event)
        if (desktopImEventKey(event) !== eventKey) return unavailable
        const group = route.group
        const authorizeGroupFile = async () => {
          if (!group) return true
          if (event.scope.chatType !== 'group' || event.scope.chatId !== group.id) return false
          const owner = event.scope.platformUserId === group.ownerPlatformUserId
          if (typeof url === 'string') return await authorizeRemoteGroup?.(active) === true
          if (typeof filePath === 'string') return owner && await authorizeRemoteGroup?.(active) === true
          return owner && await group.authorizeFile(event)
        }
        if (!group && (event.scope.chatType !== 'c2c' || event.scope.platformUserId !== route.userId)) return unavailable
        const authorizeEvent = async () => await authorize() && await authorizeGroupFile()
        if (!await authorizeEvent()) return unavailable
        const maxBytes = imOutboundMediaLimits[route.connection.platform]
        let file: { name: string; ext: string; mime: string; data: Uint8Array; authorize?(): Promise<boolean> } | null
        if (typeof url === 'string' && openImage) {
          const image = await downloadSendFileImage(url, openImage, active)
          if ('error' in image || image.bytes.byteLength > maxBytes) return unavailable
          file = { name: '图片', ext: image.ext, mime: image.mime, data: image.bytes }
        } else if (typeof filePath === 'string' && readFile) {
          file = await readFile(filePath, active, maxBytes, {
            ...(typeof hostIdentity === 'string' ? { hostIdentity } : {}),
            ...(typeof params.fileRevision === 'string' ? { expectedRevision: params.fileRevision } : {}),
          })
          if (!file && params.fileRevision) return 'file_changed'
        } else {
          if (typeof attachId !== 'string' || !attachment || typeof attachment !== 'object') return unavailable
          // Core 已校验附件归属当前会话，群聊发送者权限由 authorizeGroupFile 复核。
          const received = await readDesktopAgentAttachmentContent(directory, attachId, attachment as Parameters<typeof readDesktopAgentAttachmentContent>[2], maxBytes)
          file = { ...received, name: received.displayName }
        }
        const canSend = async () => {
          try { return await authorizeEvent() && (!file?.authorize || await file.authorize()) && await authorizeEvent() }
          catch { return false }
        }
        if (!file?.data.byteLength || !await canSend()) return unavailable
        started = true
        const sent = await sendImMedia({ platform: route.media, scope: event.scope, file, bytes: file.data,
          qqReplyMessageId: event.scope.platform === 'qq' ? event.eventId : undefined,
          wechatContextToken: envelope.replyContext, feishuChatId: envelope.replyContext, signal: active, authorize: canSend, onQqUploadFailure, onQqMessageFailure })
        return sent?.receipt.outcome ?? unavailable
      } catch {
        return started ? 'unknown' : unavailable
      }
    },
  }
}
