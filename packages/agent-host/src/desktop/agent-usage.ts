import { addUtcDaysToDateKey, dateKeyInTimeZone, startOfDateKeyInTimeZone } from '@gugu/core/date-time'
import { loadSqliteAgentRunSecret } from '../sqlite/secret.js'
import { readDesktopAgentUsage as read, hasDesktopAgentRunUsage as has } from '@gugu/agent-store/run/sqlite/usage'

export const readDesktopAgentUsage = read.bind(null, { loadSqliteAgentRunSecret, addUtcDaysToDateKey, dateKeyInTimeZone, startOfDateKeyInTimeZone })
export const hasDesktopAgentRunUsage = has.bind(null, { loadSqliteAgentRunSecret })
