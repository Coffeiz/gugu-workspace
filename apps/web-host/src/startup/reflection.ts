import { modelNetwork } from '@gugu/model-gateway'
import { createNodeProviderTransportFactory } from '@gugu/model-gateway/providers/transport/node'
import { createOwnerReflectionExtractor } from '../modules/agent/memory/reflection/model.js'
import { createReflectionModelScope } from '../modules/agent/llm/recovery.js'
import { authorizeOwnerReflectionWrite, createPostgresOwnerReflectionSource } from '../modules/agent/memory/reflection/source.js'
import { createOwnerReflectionWork } from '../modules/agent/memory/reflection/work.js'
import { createLocalOwnerReflectionWriter } from '../modules/agent/memory/reflection/write.js'
import { createPostgresWebReflectionIntervals } from '../modules/agent/memory/reflection/intervals.js'
import { createRedisAgentReflectionInbox } from '../modules/agent/memory/reflection/queue.js'
import { agentPromptDefaults, readAgentPrompt } from '@gugu/agent/context/prompts'
import { createConfiguredWebAgentProviderBinding } from '../modules/agent/llm/configured.js'
import { createRedisLeaseCommands } from '../adapters/cache/redis-events.js'
import { writeTimestampedAgentDiagnostic } from '@gugu/agent-host/postgres/diagnostics'

import type { AgentDependencies } from './agent.js'

export async function createWebReflection(
  options: Pick<AgentDependencies, 'core' | 'pool' | 'config' | 'env' | 'loopScopeTrace' | 'publishPersonalMemoryChanged'>,
  agentRedisUrl: string, memoryEnabled: boolean,
  providerBinding: Awaited<ReturnType<typeof createConfiguredWebAgentProviderBinding>>,
  baseContext: Parameters<typeof createOwnerReflectionExtractor>[0]['context'],
  serverTimezone: string,
) {
  const { core, pool, config, env, loopScopeTrace } = options
  let work: ReturnType<typeof createOwnerReflectionWork> | undefined
  let reflectionIntervals: ReturnType<typeof createPostgresWebReflectionIntervals> | undefined
  if (memoryEnabled && process.platform === 'linux' && core.receipts) {
    const { rows: [schema] } = await pool.query<{ available: boolean; compaction: boolean }>(`
      SELECT to_regclass('web_reflection_intervals') IS NOT NULL AS available,
        EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('web_reflection_intervals')
          AND attname='compaction_through' AND NOT attisdropped) AS compaction`)
    // 未初始化业务库时管理入口仍要能启动。与启动层 migration_pending 一致，
    // 只在事务队列表就绪后注册生产者和消费者，不向旧 Redis 队列写入新任务。
    if (!schema?.available) return { work: undefined, enqueue: undefined, stageCompaction: undefined }
    const reflectionCommands = createRedisLeaseCommands(agentRedisUrl)
    const reflectionModelScope = createReflectionModelScope(config.secretKey)
    const legacyReflectionClaim = createRedisAgentReflectionInbox({ commands: reflectionCommands })
    reflectionIntervals = createPostgresWebReflectionIntervals({ pool, modelScope: reflectionModelScope, compactionEnabled: schema.compaction, secretKey: config.secretKey })
    const source = createPostgresOwnerReflectionSource(pool)
    work = createOwnerReflectionWork({
      async claim() { return await legacyReflectionClaim() ?? await reflectionIntervals?.claim() ?? null },
      writer: createLocalOwnerReflectionWriter({
        core, storageRoot: config.storageLocalPath, authorize: authorizeOwnerReflectionWrite,
        onMemoryChanged: options.publishPersonalMemoryChanged,
      }),
      checkSource: source,
      extract: createOwnerReflectionExtractor({
        pool, source, bind: providerBinding.bind, modelScope: reflectionModelScope,
        context: { ...baseContext, observation: loopScopeTrace?.forSource('reflection') },
        transport: model => createNodeProviderTransportFactory({ ...modelNetwork(env), allowLocal: !model.isByok }),
        readPrompt: async () => readAgentPrompt('reflection.md', agentPromptDefaults),
        timezone: serverTimezone,
        diagnose: () => writeTimestampedAgentDiagnostic('Web Agent 反思分支失败'),
      }),
      diagnose: () => writeTimestampedAgentDiagnostic('Web Agent 反思批次未完成'),
    })
  }
  return { work, enqueue: reflectionIntervals?.enqueue, stageCompaction: reflectionIntervals?.stageCompaction }
}
