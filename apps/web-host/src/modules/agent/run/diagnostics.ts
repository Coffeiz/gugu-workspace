import { dirname, join } from 'node:path'
import { createAgentLog } from '@gugu/log'
import { appendDiagnosticLine, createLogWriter } from '../../../shared/log-files.js'

export function createWebAgentLog(logFile: string | null, fingerprint: (value: string) => string) {
  const append = logFile ? createLogWriter(logFile) : null
  return createAgentLog({
    regular(line) {
      if (append) {
        try { append(line); return }
        catch { /* 控制台仍提供脱敏摘要。 */ }
      }
      console.info(line.trimEnd())
    },
    diagnostic: logFile ? createLogWriter(join(dirname(logFile), 'gugu-diag.log')) : appendDiagnosticLine,
    fingerprint,
  })
}
