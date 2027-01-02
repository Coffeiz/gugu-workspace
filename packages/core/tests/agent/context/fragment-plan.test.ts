import { expect, it, vi } from 'vitest'
import { assembleSubagentCatalog } from '@gugu/agent/context/modules/subagent-catalog'
import { createContextFragmentPlan } from '@gugu/agent/context/fragment-plan'
import type { ContextModule } from '@gugu/agent/context/fragments'
import { buildGreetingPrompt } from '@gugu/agent/scenes/greeting/index'
import { createGreetingScene, type GreetingSourceReaders } from '@gugu/agent/scenes/greeting/index'

it('按选择和声明顺序加载并分区，完成顺序不影响预算与片段顺序', async () => {
  const skipped = vi.fn(() => '未选择')
  const modules: ContextModule<string, string>[] = [
    { id: 'profile', region: 'snapshot', kind: 'data', async load(owner) { await Promise.resolve(); return owner }, budget: { measure: value => value.length, optional: true } },
    { id: 'summary', region: 'snapshot', kind: 'data', load: () => '摘要', budget: { measure: value => value.length, optional: true } },
    { id: 'instructions', region: 'system', kind: 'instruction', load: () => '任务', budget: { measure: value => value.length } },
    { id: 'input', region: 'turn', kind: 'data', load: () => '输入', budget: { measure: value => value.length } },
    { id: 'unused', region: 'turn', kind: 'data', load: skipped },
  ]
  const assemble = createContextFragmentPlan(modules, ['instructions', 'profile', 'summary', 'input'])
  const signal = new AbortController().signal
  const fragments = await assemble('小北', signal)
  expect(fragments.snapshot.map(part => part.value)).toEqual(['小北', '摘要'])
  expect(fragments.system.map(part => part.value)).toEqual(['任务'])
  expect(fragments.turn.map(part => part.value)).toEqual(['输入'])
  expect((await assemble('小北', signal, 6)).ordered.map(part => part.id)).toEqual(['instructions', 'profile', 'input'])
  await expect(assemble('小北', signal, 3)).rejects.toThrow('必需上下文超出预算')
  expect(skipped).not.toHaveBeenCalled()
})

it('区分空来源、读取失败与取消，非法来源在读取前拒绝', async () => {
  const read = vi.fn(() => undefined)
  const failure = new Error('读取失败')
  const modules: ContextModule<string, string>[] = [
    { id: 'empty', region: 'snapshot', kind: 'data', load: read },
    { id: 'broken', region: 'snapshot', kind: 'data', load() { throw failure } },
  ]
  expect(() => createContextFragmentPlan(modules, ['missing'])).toThrow('未知上下文来源')
  expect(() => createContextFragmentPlan(modules, ['empty', 'empty'])).toThrow('上下文来源重复')
  const controller = new AbortController()
  controller.abort()
  await expect(createContextFragmentPlan(modules, ['empty'])('小北', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(read).not.toHaveBeenCalled()
  const signal = new AbortController().signal
  await expect(createContextFragmentPlan(modules, ['empty'])('小北', signal)).resolves.toMatchObject({ snapshot: [] })
  await expect(createContextFragmentPlan(modules, ['broken'])('小北', signal)).rejects.toBe(failure)
})

it('问候只加载所选画像与摘要，并保持完整场景的原模板投影', async () => {
  const readers = {
    'clock.now': vi.fn(async () => ({ timeZone: 'Asia/Tokyo' })),
    'greeting.last-seen': vi.fn(async () => ({ lastMessageAt: new Date('2026-11-16T07:00:00Z') })),
    'greeting.recent-stance': vi.fn(async () => ({ stance: { value: '闲聊', updatedAt: new Date('2026-11-16T07:30:00Z') } })),
    'overview.projects': vi.fn(async () => ({ projects: [{ id: 1, name: '做面包', status: 'active' as const, progress: 10 }] })),
    'memory.summary': vi.fn(async () => ({ memory: { summary: '学习烘焙' } })),
    'memory.daily': vi.fn(async () => ({ memory: { daily: [{ date: '2026-11-15', note: '烤了面包' }] } })),
    'user.profile': vi.fn(async () => ({ memory: { profile: '喜欢散步' } })),
  } satisfies GreetingSourceReaders
  const signal = new AbortController().signal
  const now = () => new Date('2026-11-16T08:00:00Z')
  const selected = createGreetingScene(readers, 'UTC', ['user.profile', 'memory.summary'])
  const prompt = await selected.preparePrompt('owner-a', 'ja-JP', now, signal)
  expect(prompt).toBe(buildGreetingPrompt({ now: now(), locale: 'ja-JP', timeZone: 'UTC',
    memory: { profile: '喜欢散步', summary: '学习烘焙' } }, { includeTime: false, includeLastSeen: false }))
  for (const [id, read] of Object.entries(readers))
    expect(read).toHaveBeenCalledTimes(id === 'user.profile' || id === 'memory.summary' ? 1 : 0)

  const instructionsOnly = await createGreetingScene(readers, 'UTC', []).preparePrompt('owner-a', 'ja-JP', now, signal)
  expect(instructionsOnly).toContain('自然な日本語')
  expect(instructionsOnly).not.toMatch(/【当前日期和时间】|【上次和你说话】|近期上下文（仅供/)
  for (const [id, read] of Object.entries(readers))
    expect(read).toHaveBeenCalledTimes(id === 'user.profile' || id === 'memory.summary' ? 1 : 0)

  const full = createGreetingScene(readers, 'UTC')
  expect(await full.preparePrompt('owner-a', 'ja-JP', now, signal)).toBe(buildGreetingPrompt({
    now: now(), locale: 'ja-JP', timeZone: 'Asia/Tokyo', lastMessageAt: new Date('2026-11-16T07:00:00Z'),
    stance: { value: '闲聊', updatedAt: new Date('2026-11-16T07:30:00Z') },
    projects: [{ id: 1, name: '做面包', status: 'active', progress: 10 }],
    memory: { profile: '喜欢散步', summary: '学习烘焙', daily: [{ date: '2026-11-15', note: '烤了面包' }] },
  }))
})

it('已授权子 Agent 目录保持稳定顺序，空目录不改主提示词', () => {
  const prefix = '合成主指令'
  const catalog = [
    { id: 'builtin:searcher', description: '查找合成资料' },
    { id: 'builtin:reporter', description: '汇总合成资料' },
  ]
  const assembled = assembleSubagentCatalog(prefix, catalog)
  expect(assembleSubagentCatalog(prefix, [])).toBe(prefix)
  expect(assembleSubagentCatalog(prefix, [...catalog].reverse())).toBe(assembled)
  expect(assembled?.split('\n').slice(0, 5)).toEqual([
    prefix, '', '可委派的子 Agent', 'builtin:reporter：汇总合成资料', 'builtin:searcher：查找合成资料',
  ])
  expect(assembled).toContain('agent_list({type:"subagent"})')
  expect(assembled).toContain('agent_create({type:"subagent",agent_id:')
  expect(assembled).toContain('agent_read({target})')
  expect(assembled).toMatch(/next_cursor.*cursor/)
  expect(assembled).toContain('agent_wait({targets:[{target}]})')
  expect(assembled).not.toMatch(/agent_message|agent_inspect|allowBackgroundReport|lifecycle=/)
})
