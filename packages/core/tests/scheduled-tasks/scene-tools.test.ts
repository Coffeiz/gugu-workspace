import { describe, expect, it } from 'vitest'
import { createScheduledTaskRunToolPorts } from '@gugu/agent-host/tools/scheduled'
import type { ToolDefinition } from '@gugu/agent/tools/contracts'
import type { ScheduledShellBinding } from '@gugu/agent/scenes/task/shell'

const identity = { ownerId: 'owner', sessionId: 'scheduled-task:7', runId: 'run' }
const groupScope = { ownerId: 'owner', platform: 'qq', botId: '1', scopeType: 'group', scopeId: '群一' } as const

function tool(name: string, extra: Partial<ToolDefinition> = {}): ToolDefinition {
  return {
    definition: { name, schema: { type: 'function', function: { name, parameters: { type: 'object', properties: {} } } } },
    effect: 'read',
    validate: input => ({ success: true, data: input }),
    execute: async () => ({ kind: 'completed', successful: true, mutated: false, value: { name } }),
    ...extra,
  }
}

const memory = (scope: string) => tool('search_memory', {
  execute: async () => ({ kind: 'completed', successful: true, mutated: false, value: { scope } }),
})
const ownerDefinitions = [
  tool('get_current_time'),
  tool('note_search'),
  tool('note_create', { effect: 'write' }),
  tool('delete_item', { effect: 'write', destructive: true }),
  memory('owner'),
]
const groupDefinitions = [tool('group_context_search'), memory('group')]

const shell: ScheduledShellBinding = {
  supportsSystem: true, systemOnly: true,
  async read() { return { revision: 'grant-1', workspaceId: null, filesystemGrantId: null, systemEnabled: true } },
  async execute(_input, options) {
    await options.assertAuthorized()
    return { kind: 'completed', successful: true, executed: true, mutated: true, value: { ok: true } }
  },
}

async function prepare(group: boolean, groupAuthorized = true, definitions: ToolDefinition[] = groupDefinitions) {
  const task = { id: '7', ownerId: 'owner', workspaceId: null, channels: ['qq'], ...(group ? { groupScope } : {}) }
  const ports = createScheduledTaskRunToolPorts({
    identity, task,
    async assertLease() {}, async isCurrent() { return true },
    ownerDefinitions, definitions, shell,
    async isGroupScopeCurrent() { return groupAuthorized },
    async isGroupMemoryCurrent() { return groupAuthorized },
  })
  const signal = new AbortController().signal
  const configuration = await ports.preparation.configuration(identity, signal)
  const scope = { identity, roundId: '1', signal, resolution: null,
    discoverRelatedTools: () => ports.preparation.discover(configuration, signal),
    async execute(): Promise<never> { throw new Error('定时任务不执行通用进程') } }
  return {
    names: (await ports.preparation.discover(configuration, signal)).map(item => item.name).sort(),
    toolNames: [...configuration.toolNames].sort(),
    dispatch: (name: string, input: unknown = {}) => ports.tools.dispatch({ id: `call-${name}`, name, input }, scope),
  }
}

describe('群定时任务与 owner 定时任务的工具权限', () => {
  it('群投递与 owner 任务发现同一批工具，含写工具与 Shell', async () => {
    const owner = await prepare(false)
    const group = await prepare(true)
    expect(group.names).toEqual(owner.names)
    expect(group.toolNames).toEqual(owner.toolNames)
    for (const name of ['get_current_time', 'note_search', 'note_create', 'shell'])
      expect(group.names).toContain(name)
    // 没有持久确认端口的危险工具在两边都不可见。
    expect(group.names).not.toContain('delete_item')
  })

  it('群投递可实际执行写工具与 Shell', async () => {
    const group = await prepare(true)
    await expect(group.dispatch('note_create', { title: '合成笔记' })).resolves.toMatchObject({ kind: 'completed', successful: true })
    await expect(group.dispatch('shell', { command: 'pwd', scope: 'system' })).resolves.toMatchObject({ kind: 'completed', executed: true })
  })

  it('同名工具以群范围定义为准，装配不会因重名失败', async () => {
    const group = await prepare(true)
    await expect(group.dispatch('search_memory', { query: '合成' })).resolves.toMatchObject({ value: { scope: 'group' } })
    const owner = await prepare(false, true, [])
    await expect(owner.dispatch('search_memory', { query: '合成' })).resolves.toMatchObject({ value: { scope: 'owner' } })
  })

  it('群历史与群记忆仍按当前群授权可见，撤权不影响 owner 能力', async () => {
    const authorized = await prepare(true)
    expect(authorized.names).toContain('group_context_search')
    const revoked = await prepare(true, false)
    expect(revoked.names).not.toContain('group_context_search')
    expect(revoked.names).not.toContain('search_memory')
    expect(revoked.names).toContain('note_create')
    expect(revoked.names).toContain('shell')
  })
})
