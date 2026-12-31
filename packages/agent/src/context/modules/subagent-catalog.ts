import { searcherDefinition } from '../../subagent/searcher/definition.js'
import { compileContextFragments } from '../fragment-plan.js'

export const builtinSubagentCatalog = [searcherDefinition] as const

/** 调用方传入已授权的目录。按 ID 排序，使相同目录的 system 前缀保持稳定。 */
export function assembleSubagentCatalog(system: string | undefined,
  entries: readonly { id: string; description: string }[]): string | undefined {
  if (!entries.length) return system
  const catalog = [...entries].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  const fragments = compileContextFragments([
    { id: 'main.instructions', region: 'system', kind: 'instruction', value: system ?? '' },
    { id: 'main.subagent_catalog', region: 'system', kind: 'instruction',
      value: [
        '可委派的子 Agent',
        ...catalog.map(entry => `${entry.id}：${entry.description}`),
        '',
        '优先复用同一会话已有的子 Agent。用 agent_list({type:"subagent"}) 找目标；追问、补查或纠错时，用 agent_send 的 target 和 message 把新增要求发给原 child:… 目标。运行中追加消息，完成后原目标可在本轮或后续轮次续聊，沿用子会话历史。只发送增量要求，勿重复派单。',
        '需要独立并行或隔离上下文时，用 agent_create({type:"subagent",agent_id:目录 ID,task:任务说明}) 委派。说明目标、范围、已授权资料和预期结果。独立耗时任务可传 allow_background_report:true，先完成不依赖结果的工作。',
        '用 agent_read({target}) 查看简短状态及消息与已结束工具摘要。需要更早的历史时，用 next_cursor 作为下次的 cursor。需要等待回报时，用 agent_wait({targets:[{target}]})，默认等最新执行。多次交办时用 agent_wait({targets:[{target,run_id}]}) 锁定对应回执，run_id 取自该次派单，不传给子任务的 agent_read。可加 timeout（秒）。超时后子任务继续运行，等待期间无需轮询。登记成功后回执标明已登记：直接向用户汇报当前进展并结束本轮回复，勿再调用 agent_wait 或 agent_read 查看同一目标。',
        '失败或取消后先用 agent_read 核对原因，确需重做时另建子任务。收到报告后核对执行编号、关键结论和来源。证据不足时请原助手补查，最后整合回复。',
      ].join('\n') },
  ])
  return fragments.system.map(fragment => fragment.value).filter(Boolean).join('\n\n')
}
