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
import * as background from './background-wait.js'
import * as peer from './peer-wait.js'
import * as wake from './wake-anchor.js'
import * as retention from './retention.js'

type Db = Kysely<Database>

// 宿主只消费端口公开的能力，具体 SQL 和模块私有辅助函数留在存储包。
export const {
  registerBackgroundWait, claimBackgroundWait, readReadyBackgroundWaits,
  dispatchBackgroundWait, flushBackgroundWaits, readNextBackgroundWaitDeadline, readBackgroundWakeCandidates,
}: SubagentBackgroundWaitPort<Db, Db> = background
export const { expediteExternalWaits }: SubagentPeerWaitPort<Db, Db> = peer
export const { readDesktopImDelivery, backgroundWaitAnchorKind, writeBackgroundWakeAnchor }: SubagentWakeAnchorPort<Db, Db> = wake
export const { cleanupSubagentSessions }: SubagentRetentionPort<Db> = retention
export const createPostgresSubagentRetention: SubagentRetentionFactory<Pool> = retention.createPostgresSubagentRetention

type Assert<T extends true> = T

/**
 * 编译期护栏：本包的状态实现必须满足 @gugu/agent 声明的状态访问端口，签名漂移即类型错误。
 * 「可传 tx」与「自持事务」在端口上分属不同接口，实现不得把两者混成同一形态。
 * 方言参数（SubagentDialect）在端口上必须显式传递。
 */
export type SubagentStatePortCheck =
  Assert<ReturnType<typeof createSubagentDeliveryStore> extends SubagentDeliveryStatePort<Transaction<Database>, Kysely<Database>> ? true : false>
  & Assert<typeof import('./delivery-store.js') extends SubagentDeliveryModulePort<Kysely<Database>> ? true : false>
  & Assert<Parameters<typeof createSubagentDeliveryStore>[4] extends SubagentRunRegistrar<Transaction<Database>> | undefined ? true : false>
  & Assert<ReturnType<typeof createAgentInbox> extends SubagentInboxStatePort<Kysely<Database>> ? true : false>
  & Assert<Parameters<typeof createSubagentDeliveryStore>[3] extends SubagentDialect ? true : false>
