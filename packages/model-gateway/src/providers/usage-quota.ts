// 额度、积分和钱包是不同的计量单位。缺失字段不代表零余额。
export type QuotaWindow = {
  window_minutes: number
  remaining_percent: number
  reset_at?: string
  disabled?: boolean
}

export type HarnessUsage =
  | { type: 'quota'; groups: { name: string; windows: QuotaWindow[] }[]
      credits?: { balance?: string; unlimited?: boolean; has_credits?: boolean }
      reset_credits?: number }
  | { type: 'balance'; wallets: { currency: 'CNY' | 'USD'; balance: number; bonus: boolean }[] }

type Unit = 'day' | 'hour' | 'minute' | 'second'
const suffix = { day: 'd', hour: 'h', minute: 'm', second: 's' }
type Part = [Unit, number]

/** 重置倒计时只显示相邻两档，窗口长度则保留精确分钟。 */
export function resetParts(reset: string, now: number): Part[] {
  const seconds = Math.ceil((Date.parse(reset) - now) / 1000)
  if (!(seconds > 0)) return []
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  if (hours >= 24) return [['day', Math.floor(hours / 24)], ['hour', hours % 24]]
  if (hours) return [['hour', hours], ['minute', minutes % 60]]
  if (minutes) return [['minute', minutes], ['second', seconds % 60]]
  return [['second', seconds]]
}

export function resetDuration(reset: string, now: number) {
  return resetParts(reset, now).map(([unit, n], i) => String(n).padStart(i ? 2 : 1, '0') + suffix[unit]).join('') || 'due'
}

export function windowDuration(minutes: number) {
  return minutes % 1440 === 0 ? minutes / 1440 + 'd' : minutes % 60 === 0 ? minutes / 60 + 'h' : minutes + 'm'
}

export function quotaPercent(n: number) {
  if (n > 0 && n < 0.01) return '<0.01%'
  return Number(n.toFixed(2)) + '%'
}
