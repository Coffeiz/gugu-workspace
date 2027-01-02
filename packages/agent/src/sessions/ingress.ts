import { CoreError } from '../shared/core-contracts.js'

export const backgroundWaitAnchorKind = 'subagent_background_wake'

export type DesktopAgentSource = { id: number; title: string; driver: string }
export type DesktopGroupSender = { id: string; name?: string; botId?: string; otherBotNames?: unknown; platformSentMs?: number; eventReceivedMs?: number }

export function desktopImTimestamp(value: unknown): number | null {
  if (value === undefined) return null
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > 8_640_000_000_000_000)
    throw new CoreError('invalid_request', '即时通讯消息时间无效')
  return value
}

export function serializeDesktopOtherBotNames(otherBotNames: unknown): string | null {
  if (otherBotNames === undefined) return null
  if (!Array.isArray(otherBotNames) || otherBotNames.length > 32
    || otherBotNames.some(bot => !bot || typeof bot.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(bot.id)
      || typeof bot.name !== 'string' || !bot.name.trim() || bot.name.length > 256))
    throw new CoreError('invalid_request', '群机器人名称无效')
  return otherBotNames.length ? JSON.stringify({ otherBotNames: otherBotNames.map(({ id, name }) => ({ id, name })) }) : null
}
