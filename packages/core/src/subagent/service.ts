import type { SubagentDeliveryPort, SubagentInboxPort } from '@gugu/agent/subagent/ports'
import type { createSubagentDeliveryStore } from './delivery-store.js'
import type { createAgentInbox } from './inbox.js'

export { SubagentServiceError, createSubagentService } from '@gugu/agent/subagent/service'

type Assert<T extends true> = T

/** 编译期护栏：core 的状态实现必须满足 @gugu/agent 声明的编排端口，签名漂移即类型错误。 */
export type SubagentPortCheck =
  Assert<ReturnType<typeof createSubagentDeliveryStore> extends SubagentDeliveryPort ? true : false>
  & Assert<ReturnType<typeof createAgentInbox> extends SubagentInboxPort ? true : false>
