import { createDesktopAgentWorker } from '@gugu/agent-host/worker'
import { followProviderList } from '@gugu/model-gateway/providerlist'
import { fileURLToPath } from 'node:url'
import type { DesktopAgentRuntimeModule } from '@gugu/agent-host/desktop/agent-port'
import { CoreError } from '@gugu/core/contracts'
import { createDesktopAgentRuns as createRuns } from '../modules/agent/run/runner.js'

if (process.env.GUGU_PROVIDERLIST_DIRECTORY) followProviderList(process.env.GUGU_PROVIDERLIST_DIRECTORY)

export { CoreError as DesktopAgentCoreError }

type RuntimeArgs = Parameters<typeof createRuns>

export function createDesktopAgentRuns(
  core: RuntimeArgs[0], databasePath: RuntimeArgs[1], ownerId: RuntimeArgs[2],
  notify: RuntimeArgs[3], hostRequest: RuntimeArgs[4],
  memoryFiles?: RuntimeArgs[5], observation?: RuntimeArgs[6],
  promptDirectory = fileURLToPath(new URL('../agent-prompts/', import.meta.url)),
) {
  const runs = createRuns(core, databasePath, ownerId, notify, hostRequest, memoryFiles, observation, promptDirectory)
  const worker = createDesktopAgentWorker(runs, () => new CoreError('conflict', '桌面 Agent 正在停止'))
  return {
    ...runs,
    start: worker.bind(runs.start),
    respond: worker.bind(runs.respond),
    runScheduledInstruction: worker.guard(runs.runScheduledInstruction),
    reconcileInterruptedRuns: worker.recover,
    close: worker.close,
  }
}

export const desktopAgentRuntimeModule = {
  createDesktopAgentRuns,
  DesktopAgentCoreError: CoreError,
} satisfies DesktopAgentRuntimeModule
