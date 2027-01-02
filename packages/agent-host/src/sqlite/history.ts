import { writeSqliteAgentHistory as write } from '@gugu/core/sessions/sqlite-history'
import { preserveSqliteSessionControls } from '@gugu/agent-store/context/source'
import { enqueueSessionIndex } from '@gugu/core/host/worker-rag'

const historyEffects = { preserveSqliteSessionControls, enqueueSessionIndex }
export const writeSqliteAgentHistory = write.bind(null, historyEffects)
