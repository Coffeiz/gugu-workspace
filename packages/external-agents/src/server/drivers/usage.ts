import type { HarnessUsage, QuotaWindow } from '../../shared/ui.js'
import { object, type Frame } from '../rpc.js'

export function quotaWindow(minutes: unknown, remaining: unknown, reset: number, disabled?: unknown): QuotaWindow[] {
  if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes <= 0 ||
      typeof remaining !== 'number' || !Number.isFinite(remaining) || remaining < 0 || remaining > 100) return []
  return [{ window_minutes: minutes, remaining_percent: remaining,
    ...(reset > 0 && Number.isFinite(new Date(reset).getTime()) && { reset_at: new Date(reset).toISOString() }),
    ...(disabled === true && { disabled: true }) }]
}

export function codexUsage(data: Frame): HarnessUsage | undefined {
  const rate = object(data.rateLimits)
  const windows = [rate.primary, rate.secondary].map(object).flatMap(w =>
    quotaWindow(w.windowDurationMins, typeof w.usedPercent === 'number' ? 100 - w.usedPercent : null,
      typeof w.resetsAt === 'number' ? w.resetsAt * 1000 : 0))
  const raw = object(rate.credits)
  // 原生余额为十进制字符串，避免货币换算、精度损失和透传额外账户字段。
  const credits = {
    ...(typeof raw.balance === 'string' && /^-?\d+(?:\.\d+)?$/u.test(raw.balance) && { balance: raw.balance }),
    ...(typeof raw.hasCredits === 'boolean' && { has_credits: raw.hasCredits }),
    ...(typeof raw.unlimited === 'boolean' && { unlimited: raw.unlimited }),
  }
  const count = object(data.rateLimitResetCredits).availableCount
  const reset = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined
  const hasCredits = Object.keys(credits).length > 0
  if (windows.length || hasCredits || reset !== undefined) return {
    type: 'quota', groups: windows.length ? [{ name: 'Codex', windows }] : [],
    ...(hasCredits && { credits }), ...(reset !== undefined && { reset_credits: reset }),
  }
}
