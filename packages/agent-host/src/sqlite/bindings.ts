import { sessionEffects } from './store.js'
import { admissionEffects } from './admission.js'
import { writeSqliteAgentHistory } from './history.js'
import { applySqliteAgentSnapshot } from '@gugu/agent-store/context/source'

export const sqliteAgentBindings = { sessionEffects, admissionEffects, writeSqliteAgentHistory, applySqliteAgentSnapshot }
