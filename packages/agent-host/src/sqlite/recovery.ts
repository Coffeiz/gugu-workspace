import * as recovery from '@gugu/agent-store/run/sqlite/recovery'
import { writeSqliteAgentHistory } from './history.js'
import { sessionEffects } from './store.js'
import { loadSqliteAgentRunSecret } from './secret.js'

const ports = { writeSqliteAgentHistory, sessionEffects, loadSqliteAgentRunSecret }
export const settleClosedSqliteInteraction = recovery.settleClosedSqliteInteraction.bind(null, ports)
export const settleCancelledSqliteSubagentWait = recovery.settleCancelledSqliteSubagentWait.bind(null, ports)
export const settleExclusiveSqliteAgentRuns = recovery.settleExclusiveSqliteAgentRuns.bind(null, ports)
export const settleStoppedSqliteAgentRun = recovery.settleStoppedSqliteAgentRun.bind(null, ports)
