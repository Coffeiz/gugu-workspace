import { effectiveTimezone } from '@/utils/userTimezone'

export interface SessionTimeFormatters {
  dayKey: Intl.DateTimeFormat
  time: Intl.DateTimeFormat
  monthDay: Intl.DateTimeFormat
  fullDate: Intl.DateTimeFormat
}

// 侧栏展开时会一次性渲染多条会话，格式化器按语言和时区复用。
export function createSessionTimeFormatters(language: string, timeZone = effectiveTimezone()): SessionTimeFormatters {
  return {
    dayKey: new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }),
    time: new Intl.DateTimeFormat(language, { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }),
    monthDay: new Intl.DateTimeFormat(language, { month: 'numeric', day: 'numeric' }),
    fullDate: new Intl.DateTimeFormat(language, { year: 'numeric', month: 'numeric', day: 'numeric' }),
  }
}

export function formatSessionTime(
  raw: string | undefined,
  formatters: SessionTimeFormatters,
  yesterdayLabel: string,
): string {
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const { dayKey, time, monthDay, fullDate } = formatters
  if (dayKey.format(date) === dayKey.format(now)) return time.format(date)
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (
    date.getFullYear() === yesterday.getFullYear()
    && date.getMonth() === yesterday.getMonth()
    && date.getDate() === yesterday.getDate()
  ) return yesterdayLabel
  return (date.getFullYear() === now.getFullYear() ? monthDay : fullDate).format(date)
}
