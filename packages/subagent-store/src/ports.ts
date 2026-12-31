import type { Kysely, Transaction } from 'kysely'
import type { Pool } from 'pg'
import type { Database } from '@gugu/database/schema'
import type { SubagentBackgroundWaitPort } from '@gugu/agent/subagent/state/background-wait'
import type { SubagentDialect } from '@gugu/agent/subagent/state/common'
import type { SubagentDeliveryModulePort, SubagentDeliveryStatePort, SubagentRunRegistrar } from '@gugu/agent/subagent/state/delivery'
import type { SubagentInboxStatePort } from '@gugu/agent/subagent/state/inbox'
import type { SubagentPeerWaitPort } from '@gugu/agent/subagent/state/peer-wait'
import type { SubagentRetentionFactory, SubagentRetentionPort } from '@gugu/agent/subagent/state/retention'
import type { SubagentWakeAnchorPort } from '@gugu/agent/subagent/state/wake-anchor'
import type { createSubagentDeliveryStore } from './delivery-store.js'
import type { createAgentInbox } from './inbox.js'
import type { createPostgresSubagentRetention } from './retention.js'

type Assert<T extends true> = T

/**
 * 编译期护栏：本包的状态实现必须满足 @gugu/agent 声明的状态访问端口，签名漂移即类型错误。
 * 「可传 tx」与「自持事务」在端口上分属不同接口，实现不得把两者混成同一形态。
 * 工厂返回值与模块命名空间各自对齐；方言参数（SubagentDialect）在端口上必须显式传递。
 */
export type SubagentStatePortCheck =
  Assert<ReturnType<typeof createSubagentDeliveryStore> extends SubagentDeliveryStatePort<Transaction<Database>, Kysely<Database>> ? true : false>
  & Assert<typeof import('./delivery-store.js') extends SubagentDeliveryModulePort<Kysely<Database>> ? true : false>
  & Assert<Parameters<typeof createSubagentDeliveryStore>[4] extends SubagentRunRegistrar<Transaction<Database>> | undefined ? true : false>
  & Assert<ReturnType<typeof createAgentInbox> extends SubagentInboxStatePort<Kysely<Database>> ? true : false>
  & Assert<typeof import('./background-wait.js') extends SubagentBackgroundWaitPort<Kysely<Database>, Kysely<Database>> ? true : false>
  & Assert<typeof import('./peer-wait.js') extends SubagentPeerWaitPort<Kysely<Database>, Kysely<Database>> ? true : false>
  & Assert<typeof import('./wake-anchor.js') extends SubagentWakeAnchorPort<Kysely<Database>, Kysely<Database>> ? true : false>
  & Assert<typeof import('./retention.js') extends SubagentRetentionPort<Kysely<Database>> ? true : false>
  & Assert<typeof createPostgresSubagentRetention extends SubagentRetentionFactory<Pool> ? true : false>
  & Assert<SubagentDialect extends 'sqlite' | 'postgres' ? true : false>
