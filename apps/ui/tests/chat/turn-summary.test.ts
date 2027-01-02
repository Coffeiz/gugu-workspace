// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref, watch } from 'vue'
import { useTurnCollapse } from '@/components/common/chat/messages/tools/useTurnCollapse'
import { mapSessionMessageDelta, sortSessionTimelineMessages } from '@/components/common/chat/sessions/sessionMessageSync'
import { projectChatRows } from '@/components/common/chat/messages/tools/toolActivity'
import { extractTurnArtifacts } from '@/components/common/chat/messages/tools/turnArtifacts'
import { planChatWorkSummaries, computeTurnElapsedMs, formatTurnWorkedLabel, planTurnWorkSummaries, resolveTurnSummaryRole, shouldKeepAssistantVisible } from '@/components/common/chat/messages/tools/turnSummary'

describe('整轮工作过程折叠计划', () => {
  it('有已确认的最终回复且存在中间过程时折叠，并按用户发消息到最终回复计算耗时', () => {
    const plans = planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00.000Z' },
      { key: 'a1', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:04.000Z' },
      { key: 't1', role: 'tool', hasTools: true, timestamp: '2026-12-29T10:00:08.000Z' },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:01:24.000Z', endTimestamp: '2026-12-29T10:01:24.000Z' },
    ])
    expect(plans).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 2, finalIndex: 3, elapsedMs: 84_000 },
    ])
    expect(formatTurnWorkedLabel(plans[0]!.elapsedMs)).toBe('工作了 1m24s')
  })

  it('中间中断、流式输出中、等待确认或没有最终回复时保留原本展开布局', () => {
    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true, interrupted: true },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:10Z' },
    ])).toEqual([])

    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'final', role: 'assistant', hasText: true, streaming: true },
    ])).toEqual([])

    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:10Z' },
    ], { active: true })).toEqual([])

    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true },
    ])).toEqual([])
  })

  it('白名单保留确认卡与智能体间消息（member）可见，其余步骤分段折叠并按白名单消息边界分别计算耗时；普通一问一答不生成摘要行', () => {
    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't0', role: 'tool', hasTools: true },
      { key: 's1', role: 'system', hasText: true },
      { key: 'm1', role: 'member', hasText: true, timestamp: '2026-12-29T10:00:04Z' },
      { key: 'i1', role: 'interaction', timestamp: '2026-12-29T10:00:06Z' },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:10Z' },
    ])).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 2, finalIndex: 6, elapsedMs: 4_000 },
      { key: 'u1:1', startIndex: 5, endIndex: 5, finalIndex: 6, elapsedMs: 4_000 },
    ])

    // 中间白名单行与前序步骤均缺少时间戳时，回退为 undefined，不复用整轮耗时
    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't0', role: 'tool', hasTools: true },
      { key: 'm1', role: 'member', hasText: true },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:10Z' },
    ])).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 1, finalIndex: 4, elapsedMs: undefined },
      { key: 'u1:1', startIndex: 3, endIndex: 3, finalIndex: 4, elapsedMs: undefined },
    ])

    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true },
      { key: 'final', role: 'assistant', hasText: true },
    ])).toEqual([])
  })

  it('末尾连续多条已确认助手正文（如后台任务收尾确认或分段回复）全部保留可见', () => {
    // 工具后连续 3 条助手消息：仅折叠工具，3 条正文全部可见，finalIndex 指向首条可见正文
    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 't2', role: 'tool', hasTools: true },
      { key: 'a1', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:10Z' },
      { key: 'a2', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:25Z' },
      { key: 'a3', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:30Z' },
    ])).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 2, finalIndex: 3, elapsedMs: 30_000 },
    ])

    // 中间夹了工具的助手过渡语仍随工具折叠，仅末尾连续 2 条正文保留
    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 'a0', role: 'assistant', hasText: true },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'a1', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:12Z' },
      { key: 'a2', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:20Z' },
    ])).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 2, finalIndex: 3, elapsedMs: 20_000 },
    ])

    // 无工具且全部为连续助手消息时，不生成摘要
    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true },
      { key: 'a1', role: 'assistant', hasText: true },
      { key: 'a2', role: 'assistant', hasText: true },
    ])).toEqual([])
  })

  it('来自咕咕或其他智能体的派单消息（isHandoff）同样作为回合起点折叠中间步骤', () => {
    const plans = planTurnWorkSummaries([
      { key: 'h1', role: 'user', isHandoff: true, hasText: true, timestamp: '2026-12-29T12:57:00Z' },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T12:57:08Z' },
    ])
    expect(plans).toEqual([
      { key: 'h1', startIndex: 1, endIndex: 1, finalIndex: 2, elapsedMs: 8_000 },
    ])
  })

  it('上下文压缩提示（context_compacted）纳入整轮折叠，不拆散工作过程', () => {
    const plans = planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'c1', role: 'context_compacted' },
      { key: 't2', role: 'tool', hasTools: true },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:30Z' },
    ])
    expect(plans).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 3, finalIndex: 4, elapsedMs: 30_000 },
    ])
  })

  it('生图、看图和发送文件产物（keepVisible）保留在折叠区外可见，前后普通步骤各自折叠并分段计算耗时', () => {
    const plans = planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'img', role: 'tool', hasTools: true, keepVisible: true, timestamp: '2026-12-29T10:00:05Z' },
      { key: 't2', role: 'tool', hasTools: true },
      { key: 'sent', role: 'assistant', hasFiles: true, keepVisible: true, timestamp: '2026-12-29T10:00:12Z' },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:15Z' },
    ])
    expect(plans).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 1, finalIndex: 5, elapsedMs: 5_000 },
      { key: 'u1:1', startIndex: 3, endIndex: 3, finalIndex: 5, elapsedMs: 7_000 },
    ])
  })

  it('缺失或倒挂时间戳时回退到中性标题，不显示异常耗时', () => {
    expect(computeTurnElapsedMs(undefined, '2026-12-29T10:00:10Z')).toBeUndefined()
    expect(computeTurnElapsedMs('2026-12-29T10:00:20Z', '2026-12-29T10:00:10Z')).toBeUndefined()
    expect(formatTurnWorkedLabel(undefined)).toBe('工作过程')
  })

  it('运行中插入引导消息（isSteer）时，上一条消息到引导消息之间的过程折叠为「工作了 xx」', () => {
    const plans = planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 'a1', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:03Z' },
      { key: 't1', role: 'tool', hasTools: true, timestamp: '2026-12-29T10:00:05Z', endTimestamp: '2026-12-29T10:00:12Z' },
      { key: 'steer1', role: 'user', isSteer: true, hasText: true, timestamp: '2026-12-29T10:00:14Z' },
      { key: 't2', role: 'tool', hasTools: true, timestamp: '2026-12-29T10:00:15Z' },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:30Z' },
    ], { active: true })
    expect(plans).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 2, finalIndex: 3, elapsedMs: 12_000 },
    ])

    const completed = planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'steer1', role: 'user', isSteer: true, hasText: true, timestamp: '2026-12-29T10:00:09Z' },
      { key: 't2', role: 'tool', hasTools: true },
      { key: 'final', role: 'assistant', hasText: true, timestamp: '2026-12-29T10:00:25Z' },
    ])
    expect(completed).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 1, finalIndex: 2, elapsedMs: 9_000 },
      { key: 'steer1', startIndex: 3, endIndex: 3, finalIndex: 4, elapsedMs: 16_000 },
    ])
  })

  it('引导消息前保留白名单行可见，分段计算耗时，且存在流式输出或中断时不提前折叠', () => {
    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'i1', role: 'interaction', timestamp: '2026-12-29T10:00:04Z' },
      { key: 't2', role: 'tool', hasTools: true, endTimestamp: '2026-12-29T10:00:11Z' },
      { key: 'steer1', role: 'user', isSteer: true, hasText: true, timestamp: '2026-12-29T10:00:12Z' },
    ], { active: true })).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 1, finalIndex: 4, elapsedMs: 4_000 },
      { key: 'u1:1', startIndex: 3, endIndex: 3, finalIndex: 4, elapsedMs: 7_000 },
    ])

    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true, timestamp: '2026-12-29T10:00:00Z' },
      { key: 't1', role: 'tool', hasTools: true, streaming: true },
      { key: 'steer1', role: 'user', isSteer: true, hasText: true, timestamp: '2026-12-29T10:00:10Z' },
    ], { active: true })).toEqual([])
  })

  it('群聊其他成员消息作为新回合起点，避免跨天复用前一条 owner 消息导致耗时虚高', () => {
    expect(resolveTurnSummaryRole({ hasToolGroup: false, msgRole: 'member' })).toBe('user')
    expect(resolveTurnSummaryRole({ hasToolGroup: false, msgRole: 'member', subagentOutput: true })).toBe('member')
    expect(resolveTurnSummaryRole({ hasToolGroup: false, msgRole: 'ai', agentMessage: true })).toBe('member')

    const plans = planTurnWorkSummaries([
      { key: 'owner-old', role: resolveTurnSummaryRole({ hasToolGroup: false, msgRole: 'user' }), hasText: true, timestamp: '2026-12-29T15:45:00Z' },
      { key: 'old-reply', role: resolveTurnSummaryRole({ hasToolGroup: false, msgRole: 'ai' }), hasText: true, timestamp: '2026-12-29T15:48:00Z' },
      { key: 'm1', role: resolveTurnSummaryRole({ hasToolGroup: false, msgRole: 'member' }), hasText: true, timestamp: '2026-12-31T09:16:00Z' },
      { key: 't1', role: resolveTurnSummaryRole({ hasToolGroup: true, msgRole: 'tool' }), hasTools: true, timestamp: '2026-12-31T09:16:05Z' },
      { key: 'm2', role: resolveTurnSummaryRole({ hasToolGroup: false, msgRole: 'member' }), hasText: true, timestamp: '2026-12-31T09:23:00Z' },
      { key: 't2', role: resolveTurnSummaryRole({ hasToolGroup: true, msgRole: 'tool' }), hasTools: true, timestamp: '2026-12-31T09:23:10Z' },
      { key: 'final', role: resolveTurnSummaryRole({ hasToolGroup: false, msgRole: 'ai' }), hasText: true, timestamp: '2026-12-31T09:27:00Z' },
    ])
    expect(plans).toEqual([
      { key: 'm2', startIndex: 5, endIndex: 5, finalIndex: 6, elapsedMs: 240_000 },
    ])
    expect(formatTurnWorkedLabel(plans[0]!.elapsedMs)).toBe('工作了 4m00s')
  })

  it('中间助手消息含围栏代码块或超过 2 行非空内容时保留可见，单行或行内代码仍收纳', () => {
    expect(shouldKeepAssistantVisible('paths: `src/a.ts` 继续检查')).toBe(false)
    expect(shouldKeepAssistantVisible('第一行\n\n第二行')).toBe(false)
    expect(shouldKeepAssistantVisible('第一行\n第二行\n第三行')).toBe(true)
    expect(shouldKeepAssistantVisible('```mermaid\ngraph TD; A-->B\n```')).toBe(true)
    expect(shouldKeepAssistantVisible('```gugu-ui\n@metric("总数", 3)\n```')).toBe(true)
    expect(shouldKeepAssistantVisible('', '<table><tr><td>1</td></tr></table>')).toBe(true)

    expect(planTurnWorkSummaries([
      { key: 'u1', role: 'user', hasText: true },
      { key: 't1', role: 'tool', hasTools: true },
      { key: 'a1', role: 'assistant', hasText: true, keepVisible: shouldKeepAssistantVisible('结论\n- 第一项\n- 第二项') },
      { key: 't2', role: 'tool', hasTools: true },
      { key: 'a2', role: 'assistant', hasText: true, keepVisible: shouldKeepAssistantVisible('收尾\n- 已核对\n- 已清理') },
    ])).toEqual([
      { key: 'u1', startIndex: 1, endIndex: 1, finalIndex: 4, elapsedMs: undefined },
      { key: 'u1:1', startIndex: 3, endIndex: 3, finalIndex: 4, elapsedMs: undefined },
    ])

    // 最终回复本身超过 2 行或含代码块时，仍必须正常触发整轮折叠。
    expect(planTurnWorkSummaries([
      { key: 'u2', role: 'user', hasText: true },
      { key: 'a_mid', role: 'assistant', hasText: true, keepVisible: false },
      { key: 't_mid', role: 'tool', hasTools: true },
      { key: 'a_final', role: 'assistant', hasText: true, keepVisible: shouldKeepAssistantVisible('第一行\n第二行\n第三行') },
    ])).toEqual([
      { key: 'u2', startIndex: 1, endIndex: 2, finalIndex: 3, elapsedMs: undefined },
    ])
  })
})

describe('共享时间线分段保留交付内容', () => {
  it('历史回填后保留问答前的智能视图、已答卡片和最终回复', () => {
    let id = 1
    const tool = (toolName: string) => ({ kind: 'tool', toolName, toolStatus: 'success' })
    const reply = (text: string) => ({ kind: 'assistant', text })
    const timelineEvents = [
      tool('web_search'), tool('web_search'), reply('继续查询'),
      tool('web_search'), tool('list_events'), reply('补充本地数据'),
      tool('read_knowledge'), tool('list_scheduled_tasks'),
      reply('整理完成\n```gugu-ui\n@metric("总数", 3)\n```'),
      { ...tool('ask_user'), toolCallId: 'ask' }, reply('已按选择处理'),
    ].map((event, i) => ({ ...event, eventId: String(i), runId: 'run', createdAt: new Date(i * 1000).toISOString() }))
    const messages = mapSessionMessageDelta({
      timelineEvents,
      interactions: [{ id: 1, kind: 'choice', resolved: true, tool_call_id: 'ask', created_at: new Date(9500).toISOString() }],
    }, () => ++id, () => ({ role: 'user' }))
    const { rows } = projectChatRows([{ role: 'user', id: 1, text: '生成报告', time: '' }, ...sortSessionTimelineMessages(messages)])
    const plans = planChatWorkSummaries(rows, false)
    expect(plans).toHaveLength(2)
    expect(rows.filter((_, i) => !plans.some(p => p.startIndex <= i && i <= p.endIndex)).map(r => r.msg.role))
      .toEqual(['user', 'ai', 'interaction', 'ai'])
    expect(rows[plans[0]!.endIndex + 1]!.msg.text).toContain('gugu-ui')
    expect(plans.every(p => p.finalIndex === rows.length - 1)).toBe(true)
  })

  it('多次问答和引导前后保留显式链接与纯按钮，发送工具可折叠，产物区不重复提取', () => {
    const button = { message: '', buttons: [{ id: 'go', label: '查看', url: 'https://example.org' }] }
    const { rows } = projectChatRows([
      { role: 'user' }, { role: 'tool', toolName: 'send_link_buttons' }, { role: 'ai', linkButtons: button },
      { role: 'tool' }, { role: 'interaction' }, { role: 'ai', text: '[报告](https://example.org)' },
      { role: 'interaction' }, { role: 'ai', text: '~~~gugu-ui' }, { role: 'tool' },
      { role: 'user', clientMessageId: 'steer:run:1' },
      { role: 'ai', text: '检索 https://example.org' }, { role: 'ai', linkButtons: button },
      { role: 'tool' }, { role: 'ai', text: '完成' },
    ].map((msg, id) => ({ text: '', time: '', id, ...msg })))
    const ranges = (active: boolean) => planChatWorkSummaries(rows, active).map(p => [p.startIndex, p.endIndex, p.finalIndex])
    const before = [[1, 1, 9], [3, 3, 9], [8, 8, 9]]
    expect(ranges(true)).toEqual(before)
    expect(ranges(false)).toEqual([...before, [10, 10, 13], [12, 12, 13]])
    expect(extractTurnArtifacts(rows).artifacts).toEqual([])
  })

  it('区分 Markdown 导航与裸网址、图片、行内代码', () => {
    expect(shouldKeepAssistantVisible('**[查看](https://example.org/a_(b))**')).toBe(true)
    expect(shouldKeepAssistantVisible('[查看][a]\n\n[a]: https://example.org')).toBe(true)
    expect(shouldKeepAssistantVisible('', '<section class="chat-smart-view"></section>')).toBe(true)
    for (const text of ['https://example.org', '`[示例](https://example.org)`', '![图片](https://example.org)', '[x](javascript:void(0))'])
      expect(shouldKeepAssistantVisible(text)).toBe(false)
  })
})

describe('本轮自动收起工作过程', () => {
  it.each([
    { reading: false, switched: false, reduced: false, animate: true, keep: false, start: 1 },
    { reading: false, switched: false, reduced: false, animate: true, keep: false, start: 2 },
    { reading: true, switched: false, reduced: false, animate: false, keep: true },
    { reading: false, switched: true, reduced: false, animate: false, keep: false },
    { reading: false, switched: false, reduced: true, animate: false, keep: false },
  ])('上翻 $reading、切换 $switched、减少动态 $reduced', async ({ reading, switched, reduced, animate, keep, start = 1 }) => {
    const scope = effectScope()
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
    try {
      const viewport = document.createElement('div')
      Object.defineProperties(viewport, { clientHeight: { value: 400 }, scrollHeight: { value: 600 } })
      viewport.scrollTop = reading ? 100 : 200
      viewport.getBoundingClientRect = () => new DOMRect(0, 0, 320, 400)
      for (let index = start; index <= 2; index++) {
        const row = document.createElement('div')
        row.dataset.turnIndex = String(index)
        row.getBoundingClientRect = () => new DOMRect(0, index * 100, 320, 100)
        viewport.append(row)
      }
      const active = ref(true), session = ref(1), expanded = ref(new Set<string>())
      const heights: Array<{ height: number; skip: number }> = []
      scope.run(() => {
        const plans = computed(() => active.value ? [] : [{ key: 'run', startIndex: 1, endIndex: 2, finalIndex: 3 }])
        const sizes = useTurnCollapse(ref(viewport), () => session.value, () => active.value, plans, expanded, { isPinned: () => !reading, measureSummary: async () => {} })
        watch(sizes, current => heights.push(...current.values()))
      })
      if (switched) session.value++
      active.value = false
      await nextTick()
      await nextTick()
      expect(heights).toEqual(animate ? [{ height: (3 - start) * 100, skip: start - 1 }] : [])
      expect(expanded.value.has('run')).toBe(keep)
    } finally {
      scope.stop()
      vi.unstubAllGlobals()
    }
  })

  it.each([
    { pinned: true, animate: true, keep: false },
    { pinned: false, animate: false, keep: true },
  ])('传入 isPinned=$pinned 时即使像素未贴底也以贴底跟随状态为准', async ({ pinned, animate, keep }) => {
    const scope = effectScope()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    try {
      const viewport = document.createElement('div')
      Object.defineProperties(viewport, { clientHeight: { value: 400 }, scrollHeight: { value: 600 } })
      // 模拟最终回复刚撑高列表、scrollTop 尚未追平（距离底部 100px > 2px）。
      viewport.scrollTop = 100
      viewport.getBoundingClientRect = () => new DOMRect(0, 0, 320, 400)
      for (let index = 1; index <= 2; index++) {
        const row = document.createElement('div')
        row.dataset.turnIndex = String(index)
        row.getBoundingClientRect = () => new DOMRect(0, index * 100, 320, 100)
        viewport.append(row)
      }
      const active = ref(true), session = ref(1), expanded = ref(new Set<string>())
      const heights: Array<{ height: number; skip: number }> = []
      scope.run(() => {
        const plans = computed(() => active.value ? [] : [{ key: 'run', startIndex: 1, endIndex: 2, finalIndex: 3 }])
        const sizes = useTurnCollapse(ref(viewport), () => session.value, () => active.value, plans, expanded, { isPinned: () => pinned, measureSummary: async () => {} })
        watch(sizes, current => heights.push(...current.values()))
      })
      active.value = false
      await nextTick()
      await nextTick()
      expect(heights).toEqual(animate ? [{ height: 200, skip: 0 }] : [])
      expect(expanded.value.has('run')).toBe(keep)
    } finally {
      scope.stop()
      vi.unstubAllGlobals()
    }
  })
})
