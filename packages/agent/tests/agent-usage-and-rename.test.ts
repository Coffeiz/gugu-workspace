import { formatToolResult, formatToolResults } from '../dist/providers/tool-result-format.js'
import { resetDuration } from '@gugu/model-gateway/providers/usage-quota'
import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareRunCapabilities } from '../dist/context/prepare.js'
import { collaborationDirectory, createRequest, externalAgentTools, projectAgentResult, resolveAgentAction } from '../dist/tools/agents/directory.js'
import { mergeSessionDirectory } from '../dist/tools/meta/external.js'
import {
  AGENT_USAGE_PENDING_MESSAGE,
  createAgentUsageTool,
  normalizeAgentUsageItem,
  type AgentUsagePort,
} from '../dist/tools/agents/usage.js'
import { createSessionSetTool, type SessionDirectoryPort } from '../dist/tools/sessions/directory.js'

const identity = { ownerId: 'owner-1', sessionId: '1', runId: 'run-1' }
const prepIdentity = { ownerId: 'owner-1', subject: { kind: 'session' as const, id: '1' }, workspaceId: 'ws-1' }
const scope = { identity, roundId: 'round-1', signal: new AbortController().signal, resolution: null }
const call = { id: 'call-1', name: 'agent_usage', input: {} }

test('agent_usage 透传 quota / 真实 balance / pending / unavailable / unsupported，不以 0 冒充缺失', async () => {
  const port: AgentUsagePort = {
    drivers: async () => ['codex', 'dsh', 'antigravity'],
    read: async () => ({
      items: [
        {
          driver: 'codex',
          status: 'ok',
          updated_at: '2026-12-30T21:00:00.000Z',
          expired: false,
          refreshing: false,
          failed: false,
          usage: {
            type: 'quota',
            groups: [{ name: 'Codex', windows: [{ window_minutes: 300, remaining_percent: 64.5, reset_at: '2026-12-30T23:00:00.000Z' }] }],
          },
        },
        {
          driver: 'dsh',
          status: 'ok',
          updated_at: '2026-12-30T21:00:00.000Z',
          usage: {
            type: 'balance',
            wallets: [
              { currency: 'CNY', balance: 12.34, bonus: false },
              { currency: 'USD', balance: 5.67, bonus: true },
            ],
          },
        },
        { driver: 'antigravity', status: 'pending', refreshing: true },
        { driver: 'other-offline', status: 'unavailable' },
        { driver: 'workbuddy', status: 'unsupported' },
      ],
    }),
  }

  const tool = createAgentUsageTool(port)
  assert.equal(tool.effect, 'read')
  assert.equal(tool.destructive, false)

  const result = await tool.execute({}, scope, call)
  assert.equal(result.kind, 'completed')
  assert.equal(result.successful, true)
  assert.equal(result.mutated, false)

  const items = (result.value as { items: Record<string, unknown>[] }).items
  assert.equal(items.length, 5)
  assert.deepEqual(items[0]?.usage, {
    type: 'quota',
    groups: [{ name: 'Codex', windows: [{ window_minutes: 300, remaining_percent: 64.5, reset_at: '2026-12-30T23:00:00.000Z' }] }],
  })
  // DSH 真实 USD/CNY 余额不脱敏
  assert.deepEqual(items[1]?.usage, {
    type: 'balance',
    wallets: [
      { currency: 'CNY', balance: 12.34, bonus: false },
      { currency: 'USD', balance: 5.67, bonus: true },
    ],
  })
  // 冷启动 pending 给出提示且不含 usage / 0
  assert.deepEqual(items[2], {
    driver: 'antigravity',
    status: 'pending',
    refreshing: true,
    message: AGENT_USAGE_PENDING_MESSAGE,
  })
  assert.equal(Object.hasOwn(items[2]!, 'usage'), false)
  // 掉线与不支持不含 usage / 0
  assert.deepEqual(items[3], { driver: 'other-offline', status: 'unavailable' })
  assert.deepEqual(items[4], { driver: 'workbuddy', status: 'unsupported' })

  // 即使上游误传 status='ok' 但缺失 usage，也降级为 pending，不补 0
  assert.deepEqual(normalizeAgentUsageItem({ driver: 'codex', status: 'ok' }), {
    driver: 'codex',
    status: 'pending',
    message: AGENT_USAGE_PENDING_MESSAGE,
  })
})

test('agent_usage 仅开放给内置咕咕，不进 externalAgentTools，且支持 deny:agent_usage', () => {
  assert.equal(externalAgentTools(false).some((t) => t.name === 'agent_usage'), false)
  assert.equal(externalAgentTools(true).some((t) => t.name === 'agent_usage'), false)

  const toolDef = createAgentUsageTool({
    drivers: async () => ['antigravity'],
    read: async () => ({ items: [] }),
  }).definition
  const exposed = collaborationDirectory([toolDef]).tools
  assert.equal(exposed.some((t) => t.name === 'agent_usage'), true)

  const denied = collaborationDirectory([
    { ...toolDef, schema: { ...toolDef.schema, disabledCollaboration: ['agent_usage'] } },
  ]).tools
  assert.equal(denied.some((t) => t.name === 'agent_usage'), false)
})

test('prepareRunCapabilities 动态 gate：无端口或无在线驱动时摘除 agent_usage，有在线驱动时保留', async () => {
  const basePorts = {
    workspaceSupported: false,
    filterConfigured: async (names: readonly string[]) => names,
    shellPolicy: async () => ({ allowed: false, needsConfirmation: false }),
    shellState: async () => null,
    appendShellProtocol: (s: string) => s,
    catalog: async () => null,
  }
  const baseInput = {
    identity: prepIdentity,
    source: 'web',
    toolNames: ['agent_list', 'agent_usage'],
    system: 'sys',
    snapshot: 'snap',
    history: [],
    fixedPrefix: [],
  }

  // 1. 无 usageDrivers 端口（模拟 web-host）
  const noPort = await prepareRunCapabilities(baseInput, basePorts)
  assert.deepEqual([...noPort.toolNames], ['agent_list'])

  // 2. usageDrivers 返回空数组
  const emptyDrivers = await prepareRunCapabilities(baseInput, {
    ...basePorts,
    usageDrivers: async () => [],
  })
  assert.deepEqual([...emptyDrivers.toolNames], ['agent_list'])

  // 3. usageDrivers 返回在线支持驱动
  const withDrivers = await prepareRunCapabilities(baseInput, {
    ...basePorts,
    usageDrivers: async () => ['antigravity'],
  })
  assert.deepEqual([...withDrivers.toolNames], ['agent_list', 'agent_usage'])
})

test('session_set rename schema 校验标题与字段互斥', () => {
  const stubPort: SessionDirectoryPort = {
    list: async () => [],
    read: async () => null,
    configure: async () => ({ kind: 'completed', successful: true, mutated: true, value: {} }),
  }
  const tool = createSessionSetTool(stubPort)

  // 合法改名（含首尾空白 trim）
  const ok = tool.validate({ action: 'rename', session_id: 42, title: '  新标题  ' })
  assert.equal(ok.success, true)
  if (ok.success) {
    assert.equal((ok.data as { title: string }).title, '新标题')
  }

  // 拒绝纯空白 / 缺失标题 / 超长标题
  assert.equal(tool.validate({ action: 'rename', session_id: 42, title: '   ' }).success, false)
  assert.equal(tool.validate({ action: 'rename', session_id: 42 }).success, false)
  assert.equal(tool.validate({ action: 'rename', session_id: 42, title: 'a'.repeat(201) }).success, false)

  // 拒绝与模型、工作区、权限字段混传
  assert.equal(tool.validate({ action: 'rename', session_id: 42, title: '新标题', model_id: 'm1' }).success, false)
  assert.equal(tool.validate({ action: 'rename', session_id: 42, title: '新标题', workspace_id: 'personal' }).success, false)
  assert.equal(tool.validate({ action: 'rename', session_id: 42, title: '新标题', approval_mode: 'auto' }).success, false)
  assert.equal(tool.validate({ action: 'set', session_id: 42, title: '新标题', model_id: 'm1' }).success, false)
})

test('契约整理 B/C/D/E：driver 统一、长度 32000、minimax 枚举、公开层无 session_* 且 agent_set 支持 rename', () => {
  // B: mergeSessionDirectory 使用 driver 过滤
  const merged = mergeSessionDirectory([
    { session_id: 1, driver: 'gugu', source: 'web', execution_phase: 'idle', title: 'A', updated_at: '2026-12-30T01:00:00Z' },
    { session_id: 2, driver: 'minimax', source: 'minimax', execution_phase: 'idle', title: 'B', updated_at: '2026-12-30T02:00:00Z' },
  ], { driver: 'minimax', limit: 10 })
  assert.deepEqual(merged.map(r => r.session_id), [2])

  // B: agent_list 映射直接传 driver，不翻译成 platform
  const listAction = resolveAgentAction('agent_list', { driver: 'minimax', limit: 50, include_creators: true }, ['agent_list'])
  assert.equal(listAction?.args.driver, 'minimax')
  assert.equal(Object.hasOwn(listAction?.args ?? {}, 'platform'), false)
  assert.equal(listAction?.args.limit, 50)
  assert.equal(listAction?.args.include_creators, true)

  // C: agent_send 与 agent_create 均接受 > 4000 且 <= 32000 字符，拒绝 32001
  const longMsg = 'x'.repeat(10000)
  const maxMsg = 'x'.repeat(32000)
  const overMsg = 'x'.repeat(32001)
  assert.equal(resolveAgentAction('agent_send', { target: 'session:1', message: longMsg }, ['agent_send'])?.args.message, longMsg)
  assert.equal(resolveAgentAction('agent_send', { target: 'session:1', message: maxMsg }, ['agent_send'])?.args.message, maxMsg)
  assert.equal(resolveAgentAction('agent_send', { target: 'session:1', message: overMsg }, ['agent_send']), null)
  assert.equal(resolveAgentAction('agent_send', { target: 'child:abcd1234', message: maxMsg }, ['agent_message'])?.args.message, maxMsg)
  assert.equal(resolveAgentAction('agent_send', { target: 'parent', message: maxMsg }, ['parent'])?.args.message, maxMsg)
  assert.equal(createRequest.safeParse({ action: 'create', driver: 'minimax', task: maxMsg }).success, true)
  assert.equal(createRequest.safeParse({ action: 'create', driver: 'minimax', task: overMsg }).success, false)

  // D: 公开层无 session_* 工具名；agent_set 暴露 rename 分支
  const internalTools = [
    { name: 'agent_list', schema: {} },
    { name: 'agent_read', schema: {} },
    { name: 'agent_send', schema: {} },
    { name: 'agent_set', schema: { collaborationControl: true } },
    { name: 'session_interact', schema: {} },
  ]
  const exposed = collaborationDirectory(internalTools).tools
  assert.equal(exposed.some(t => t.name.startsWith('session_')), false)
  assert.equal(resolveAgentAction('agent_set', { target: 'session:42', title: '新名字' }, ['agent_set'])?.args.action, 'rename')

  // E: createRequest.driver 包含 minimax
  assert.equal(createRequest.safeParse({ action: 'create', driver: 'minimax' }).success, true)

  // B: agent_set 投影保留 driver 与 capabilities.rename，不含 platform
  const projected = projectAgentResult('agent_set', {
    session_id: 42,
    driver: 'codex',
    title: 't',
    model: { id: 'm1' },
    capabilities: { change_workspace: false, change_model: true, change_reasoning: false, rename: true },
  }) as Record<string, unknown>
  assert.equal(projected.driver, 'codex')
  assert.equal(Object.hasOwn(projected, 'platform'), false)
  assert.equal((projected.capabilities as Record<string, unknown>)?.rename, true)
})

test('额度窗口明确百分比、周期和重置倒计时，模型与详情共用表格，历史重放不读取当前时间', () => {
  const value = { queried_at: '2027-01-01T09:48:00Z', items: [{
    driver: 'codex', status: 'ok', expired: false, failed: false, refreshing: true,
    usage: { type: 'quota', credits: { balance: '0', unlimited: false }, reset_credits: 0,
      groups: [{ name: 'Codex', windows: [
        { window_minutes: 300, remaining_percent: 85, reset_at: '2027-01-01T12:23:00Z' },
        { window_minutes: 10080, remaining_percent: 70, reset_at: '2027-01-08T02:29:00Z' },
      ] }] },
  }] }
  const raw = JSON.stringify(value)
  const text = formatToolResult('agent_usage', raw, false)
  assert.match(text, /\[windows:2\]\nwindow\|remaining\|reset_in\|reset_at\n5h\|85%\|2h35m\|.*\n7d\|70%\|6d16h\|2027-01-08T02:29:00Z/)
  assert.match(text, /\[credits\]0\n\[reset_credits\]0/)
  assert.match(text, /\[refreshing\]true/)
  assert.doesNotMatch(text, /expired|failed|minutes|agent_wait/)
  const projected = projectAgentResult('agent_usage', value)
  assert.equal(formatToolResults([{ role: 'tool', tool_name: 'agent_usage', content: JSON.stringify(projected) }])[0]?.content, text)
  const wrapped = JSON.stringify({ ok: true, data: projected })
  assert.equal(formatToolResult('agent_usage', wrapped, false), text)
  assert.equal(JSON.stringify(value), raw)
})

test('多个驱动保留分组、停用、真实余额和未知状态，不把无限积分当成零', () => {
  const text = formatToolResult('agent_usage', JSON.stringify({ items: [
    { driver: 'codex', status: 'ok', usage: { type: 'quota', credits: { unlimited: true, balance: '0' }, groups: [] } },
    { driver: 'antigravity', status: 'ok', usage: { type: 'quota', groups: [
      { name: '测试组', windows: [{ window_minutes: 300, remaining_percent: 0, disabled: true }] },
    ] } },
    { driver: 'dsh', status: 'ok', usage: { type: 'balance', wallets: [{ currency: 'USD', balance: 0, bonus: false }] } },
    { driver: 'other', status: 'pending' },
  ] }), false)
  for (const part of ['[credits]unlimited', '[group]测试组', '[disabled]true', '[remaining]0%', '[currency]USD',
    '[balance]0', '[status]pending']) assert.ok(text.includes(part), part)
  assert.doesNotMatch(text, /reset_credits|reset_in/)
})

test('倒计时在日、时、分、秒和到期边界使用明确单位', () => {
  for (const [seconds, expected] of [[86400, '1d00h'], [86399, '23h59m'], [3600, '1h00m'], [3599, '59m59s'],
    [60, '1m00s'], [42, '42s'], [0, 'due'], [-1, 'due']] as const)
    assert.equal(resetDuration(new Date(seconds * 1000).toISOString(), 0), expected)
})
