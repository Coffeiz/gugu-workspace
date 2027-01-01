import { createSqliteAgentSessionSource } from '../sqlite/source.js'
import { preserveSqliteSessionControls } from '@gugu/agent-store/context/source'
import { compactDesktopSession as compact } from '@gugu/core/host/worker-sessions'

export const compactDesktopSession = compact.bind(null, { createSqliteAgentSessionSource, preserveSqliteSessionControls })
