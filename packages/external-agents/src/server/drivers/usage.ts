import type { HarnessUsage, QuotaWindow } from '../../shared/ui.js'
import { object, type Frame } from '../rpc.js'

export function quotaWindow(minutes: unknown, remaining: unknown, reset: number): QuotaWindow[] {
  if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes <= 0 ||
      typeof remaining !== 'number' || !Number.isFinite(remaining) || remaining < 0 || remaining > 100) return []
  return [{ minutes, remaining, ...(reset > 0 && Number.isFinite(new Date(reset).getTime()) && { resetsAt: reset }) }]
}

export function codexUsage(data: Frame): HarnessUsage | undefined {
  const rate = object(data.rateLimits)
  const windows = [rate.primary, rate.secondary].map(object).flatMap(w =>
    quotaWindow(w.windowDurationMins, typeof w.usedPercent === 'number' ? 100 - w.usedPercent : null,
      typeof w.resetsAt === 'number' ? w.resetsAt * 1000 : 0))
  if (windows.length) return { type: 'quota', groups: [{ name: 'Codex', windows }] }
}
