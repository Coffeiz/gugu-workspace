import { createSubagentServiceTools as createAgentSubagentServiceTools, waitInput } from '@gugu/agent/subagent/tools'
import type { createSubagentService } from '@gugu/agent/subagent/service'
import type { ReadTransfer, SubagentTransferPort } from '@gugu/agent/attachments/transfer'
import type { Kysely } from 'kysely'
import { withTransferStorage, subagentTransfer, type TransferStorage } from '../attachments/transfer.js'
import type { Database } from '../data/schema.js'

export { waitInput }

/** 编排与工具定义已在 @gugu/agent；此处只绑定 core 的附件落库实现，宿主调用签名不变。 */
export function createSubagentServiceTools(service: ReturnType<typeof createSubagentService>, audience: 'parent' | 'child' = 'parent', backgroundWait = false, transfer?: TransferStorage & { readFiles: ReadTransfer }) {
  const port: SubagentTransferPort<Kysely<Database>> | undefined = transfer && {
    readFiles: transfer.readFiles,
    withStorage: (ownerId, files, signal, run) => withTransferStorage(transfer, ownerId, files, signal, run),
    delivery: (sender, files, attach, message) => subagentTransfer(transfer, sender, files, attach, message),
  }
  return createAgentSubagentServiceTools(service, audience, backgroundWait, port)
}
