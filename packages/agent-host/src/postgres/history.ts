import type { PoolClient } from 'pg'
import type { CanonicalRunContext, RunIdentity } from '@gugu/agent/models'
import { recordAgentUsage, type AgentUsageConfig, type AgentUsageLabels } from '@gugu/agent-store/run/postgres/usage'
import { createPostgresSessionHistory } from '@gugu/core/sessions/postgres-history'

export type StagePostgresHistory = NonNullable<NonNullable<Parameters<typeof createPostgresSessionHistory>[2]>['afterSuccess']>

/** 计费作用域由可信入口解析，消息、账本、索引和回执共用终态事务。 */
export function createCanonicalHistoryWriter(resolveConfig: (identity: RunIdentity, modelIdentity: string, client: PoolClient) => Promise<AgentUsageConfig>, options?: {
  postCommitCompaction?: boolean
  usageSource?: AgentUsageLabels['source'] | ((identity: RunIdentity, client: PoolClient) => Promise<AgentUsageLabels['source']>)
  commitContinuation?(client: PoolClient, identity: RunIdentity, context: CanonicalRunContext): Promise<void>
  afterSuccess?: StagePostgresHistory
}) {
  return createPostgresSessionHistory(resolveConfig, async (client, identity, checkpoint, config, tools) => {
    const source = typeof options?.usageSource === 'function' ? await options.usageSource(identity, client) : options?.usageSource ?? 'web'
    await recordAgentUsage(client, identity, checkpoint.totalUsage, config, checkpoint.providerRounds, tools, { scenario: 'chat', source })
  }, options)
}
